// 投稿の写真をダブルタップでいいね（Instagram・Threads と同じ）。押したところに大きなハートがぽんっと出て、上へ消える。
// 送るのは「よく使う」の先頭（設定の quickReaction。初期は ❤️）。もう付けていたら、ハートを出すだけで取り消さない（Instagram と同じ）。
// どの投稿へのいいねかは、投稿の本文（NoteRow の NoteBody）が LikeTarget で渡す。引用の中の写真は、引用先でなく外の投稿になって
// しまうので、引用のカード（QuoteCard）は null を渡して、ダブルタップを使わない
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, View, type GestureResponderEvent, type ViewStyle } from "react-native";

import { feedback } from "@/lib/feedback";
import { createTapGate, DOUBLE_TAP_MS } from "@/lib/tapGesture";
import { usePrefs } from "@/lib/prefs";
import { markFailed } from "@/lib/reactionFx";
import { reactTo } from "@/nostr/actions";
import { reactionLabel, useStatsStore } from "@/nostr/stats";
import { resolveChoice, savedChoice } from "../EmojiPicker";
import { FxOnce } from "../Flair";
import { runAction } from "./noteMenu";
import { glyphLabel, ReactionGlyph } from "./ReactionChips";

/** ダブルタップで送る：まだ付けていなければ付ける。付けていれば何もしない（取り消さない） */
export function doubleTapLike(event: NDKEvent) {
  const choice = savedChoice(usePrefs.getState().quickReaction);
  const label = reactionLabel(choice.label);
  if (Object.hasOwn(useStatsStore.getState().byId[event.id]?.mine ?? {}, label)) {
    // もう付けている：ハートだけ出して、軽い手ごたえ
    feedback.tap();
    return;
  }
  // 押した瞬間に「ぽんっ」（届くのを待たない。届かなかったら runAction が「ブブッ」と知らせ、数を戻す）
  feedback.pop(true);
  runAction(
    async () => {
      const { content, emoji } = await resolveChoice(choice);
      await reactTo(event, content, emoji);
    },
    null,
    undefined,
    // 届かなかったら、＋ のボタンを小さく揺らして元に戻ったことを見せる
    { onFail: () => markFailed(event.id, "react") },
  );
}

type Heart = { id: number; x: number; y: number; tilt: number };

/** 押したところ（入れものの左上から）。iPhone・Android は locationX、Web はクリックの位置から入れものの位置を引く */
function tapPoint(e: GestureResponderEvent, el: unknown): { x: number; y: number } | null {
  const ne = e.nativeEvent as GestureResponderEvent["nativeEvent"] & { clientX?: number; clientY?: number };
  if (Platform.OS !== "web" && Number.isFinite(ne.locationX) && Number.isFinite(ne.locationY)) return { x: ne.locationX, y: ne.locationY };
  const rect = (el as { getBoundingClientRect?: () => { left: number; top: number } } | null)?.getBoundingClientRect?.();
  if (rect && Number.isFinite(ne.clientX) && Number.isFinite(ne.clientY)) return { x: (ne.clientX as number) - rect.left, y: (ne.clientY as number) - rect.top };
  return null;
}

let seq = 0;
const HEART = 84;
const clamp = (v: number, max: number) => (max > HEART ? Math.min(max - HEART / 2, Math.max(HEART / 2, v)) : v);

/**
 * ダブルタップを見分ける。1 回目は離してから DOUBLE_TAP_MS 待って onSingle（写真を開く）。そのあいだに 2 回目が触れたら
 * onSingle をやめ、離したときに、押したところにハートを出して target にいいねする。返す onPressIn・onPress を Pressable に、
 * hearts を <HeartLayer> に渡す
 */
export function useDoubleTapLike(target: NDKEvent | null, onSingle: () => void) {
  const [hearts, setHearts] = useState<Heart[]>([]);
  const [gate] = useState(() => createTapGate(DOUBLE_TAP_MS));
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onPressIn = useCallback(() => {
    if (!target) return;
    if (gate.pressIn(Date.now()) && pending.current) {
      clearTimeout(pending.current);
      pending.current = null;
    }
  }, [target, gate]);
  const onPress = useCallback(
    (e: GestureResponderEvent, el: unknown, size: { width: number; height: number }) => {
      if (!target) return onSingle();
      if (gate.press(Date.now()) === "double") {
        if (pending.current) clearTimeout(pending.current);
        pending.current = null;
        const p = tapPoint(e, el) ?? { x: size.width / 2, y: size.height / 2 };
        seq += 1;
        // 少しだけ傾けて出す（毎回同じ向きにしない）。端を押しても、入れものからはみ出して切れないように寄せる
        const heart = { id: seq, x: clamp(p.x, size.width), y: clamp(p.y, size.height), tilt: ((seq * 37) % 31) - 15 };
        setHearts((h) => [...h.slice(-2), heart]);
        doubleTapLike(target);
        return;
      }
      if (pending.current) clearTimeout(pending.current);
      pending.current = setTimeout(() => {
        pending.current = null;
        gate.settle();
        onSingle();
      }, DOUBLE_TAP_MS);
    },
    [target, onSingle, gate],
  );
  // 1 回目を待っているあいだに画面から消えたら、写真を開かない
  useEffect(
    () => () => {
      if (pending.current) clearTimeout(pending.current);
    },
    [],
  );
  const remove = useCallback((id: number) => setHearts((h) => h.filter((x) => x.id !== id)), []);
  return { hearts, onPressIn, onPress, remove };
}

/** ハートを重ねる（入れものの中に absolute で置く）。出すのは「よく使う」の先頭（初期は ❤️。スタンプならその絵） */
export function HeartLayer({ hearts, onDone }: { hearts: Heart[]; onDone: (id: number) => void }) {
  const quick = usePrefs((p) => p.quickReaction);
  if (hearts.length === 0) return null;
  const label = glyphLabel(reactionLabel(quick.label));
  return (
    <>
      {hearts.map((h) => (
        <View
          key={h.id}
          pointerEvents="none"
          style={{
            position: "absolute",
            left: h.x - HEART / 2,
            top: h.y - HEART / 2,
            width: HEART,
            height: HEART,
            transform: [{ rotate: `${h.tilt}deg` }],
          }}
        >
          <FxOnce kind="heart" onDone={() => onDone(h.id)} style={[{ width: HEART, height: HEART, alignItems: "center", justifyContent: "center" }, SHADOW]}>
            <View testID="double-tap-heart">
              <ReactionGlyph label={label} url={quick.url} size={64} />
            </View>
          </FxOnce>
        </View>
      ))}
    </>
  );
}

/** 写真の上でも見えるよう、ハートの形に沿った影（Web は drop-shadow、iPhone は形に沿う影。Android は影なし） */
const SHADOW: ViewStyle =
  Platform.OS === "web"
    ? ({ filter: "drop-shadow(0px 4px 12px rgba(0,0,0,0.35))" } as ViewStyle)
    : { shadowColor: "#000000", shadowOpacity: 0.3, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } };
