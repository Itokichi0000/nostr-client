// 投稿に押されたスタンプ（Mac 版のレトロ表示）。Misskey のように数の多い順に並べるが、枠は控えめにして絵を大きく見せる。
// 押すと同じスタンプで自分も反応（もう一度で取り消し）。指を乗せると、誰が押したかを黄色い吹き出しで出す
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";

import { displayName } from "@/lib/format";
import { unreact, reactTo } from "@/nostr/actions";
import { useCanSign } from "@/nostr/account";
import { useReactors } from "@/nostr/reactors";
import { reactionLabel, useNoteStats } from "@/nostr/stats";
import { stampByShortcode } from "@/nostr/stamps";
import { explainReadonly, runAction } from "../note/noteMenu";
import { FACE, PICKED, PRESSED, RAISED } from "./bevel";
import { DotText, RetroButton, Tooltip, useHover } from "./Retro";

/** スタンプの絵の大きさ（絵が主役） */
const STAMP = 46;
/** 文字だけのリアクション（「かわいい」など）の色。文字ごとに決まる */
const WORD_COLORS = ["#e8341c", "#ff4fa3", "#1f6fe0", "#2f8f3a", "#8a3fc8", "#d9541a"];

function wordColor(word: string): string {
  let h = 0;
  for (const ch of word) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return WORD_COLORS[h % WORD_COLORS.length];
}

/** 1 つのスタンプの絵（のろしスタンプは同梱の絵、カスタム絵文字は画像、♥ と絵文字は大きな文字、言葉は色つきの文字スタンプ） */
export function StampArt({ label, url, size = STAMP }: { label: string; url?: string; size?: number }) {
  const code = label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
  const stamp = stampByShortcode(code ?? "");
  const src = stamp?.uri ?? url;
  if (src) return <Image source={src} style={{ width: size, height: size }} contentFit="contain" transition={0} accessibilityLabel={label} />;
  if (code) return <DotText style={{ fontSize: 13 }}>{label}</DotText>;
  const shown = label === "♥" ? "❤️" : label;
  // 1〜2 文字（絵文字）は大きく、それより長い言葉は色つきの文字スタンプにする
  if ([...shown].length <= 2) return <Text style={{ fontSize: size * 0.72, lineHeight: size }}>{shown}</Text>;
  const color = wordColor(shown);
  return (
    <Text
      numberOfLines={2}
      className="font-round"
      style={{ maxWidth: size * 2.2, fontSize: 15, lineHeight: 17, color, textShadow: `1px 1px 0 #ffffff, -1px -1px 0 #ffffff, 2px 2px 0 rgba(0,0,0,0.25)` } as object}
    >
      {shown.slice(0, 12)}
    </Text>
  );
}

function ReactorsTip({ eventId, label, count }: { eventId: string; label: string; count: number }) {
  const list = useReactors(eventId, label, true);
  const profiles = useUserProfilesStore((s) => s.profiles);
  const names = list?.slice(0, 3).map((pk) => displayName(profiles.get(pk), pk)) ?? [];
  const rest = Math.max(0, count - names.length);
  return (
    <Tooltip style={{ bottom: STAMP + 14, left: 0, minWidth: 200, maxWidth: 320 }}>
      <DotText style={{ fontSize: 12 }} numberOfLines={2}>
        {list === undefined ? "だれが押したか調べています…" : names.length === 0 ? `${count} 人` : `${names.join("、")}${rest > 0 ? ` ほか ${rest} 人` : ""}`}
      </DotText>
    </Tooltip>
  );
}

function Chip({ event, label, n, url, mine, onPress }: { event: NDKEvent; label: string; n: number; url?: string; mine: boolean; onPress: () => void }) {
  const [hover, handlers] = useHover();
  return (
    <View style={{ position: "relative", zIndex: hover ? 10 : 0 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} ${n}件${mine ? "、自分も反応済み。押すと取り消し" : "。押すと同じスタンプで反応"}`}
        onPress={onPress}
        {...handlers}
        style={({ pressed }) => ({
          minWidth: STAMP + 12,
          height: STAMP + 12,
          paddingHorizontal: 4,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: mine ? PICKED : hover ? FACE : "transparent",
          boxShadow: mine || pressed ? PRESSED : hover ? RAISED : "none",
        })}
      >
        <StampArt label={label} url={url} />
        <View
          style={{
            position: "absolute",
            right: -2,
            bottom: -2,
            minWidth: 22,
            paddingHorizontal: 4,
            backgroundColor: mine ? "#e8601c" : "#ffffff",
            borderWidth: 1,
            borderColor: "#0a0a0a",
            alignItems: "center",
          }}
        >
          <DotText style={{ fontSize: 12, color: mine ? "#ffffff" : "#000000" }}>{n}</DotText>
        </View>
      </Pressable>
      {hover ? <ReactorsTip eventId={event.id} label={label} count={n} /> : null}
    </View>
  );
}

/** 押されたスタンプ。max を超える分は「もっと！」（反応した人の一覧へ） */
export function RetroStamps({ event, max = 14 }: { event: NDKEvent; max?: number }) {
  const s = useNoteStats(event.id);
  const canSign = useCanSign();
  const all = Object.entries(s.emojis)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  if (all.length === 0) return null;
  const list = all.slice(0, max);
  const mine = s.likedByMe ? reactionLabel(s.myReaction ?? "+") : null;

  const press = (label: string) => {
    if (!canSign) return explainReadonly();
    if (mine === label) return runAction(() => unreact(event), null);
    const content = label === "♥" ? "+" : label;
    const code = label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
    const url = code ? s.emojiUrls[label] : undefined;
    const emoji = code && url ? { shortcode: code, url } : undefined;
    runAction(async () => {
      if (mine) await unreact(event);
      await reactTo(event, content, emoji);
    }, null);
  };

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      {list.map(([label, n]) => (
        <Chip key={label} event={event} label={label} n={n} url={s.emojiUrls[label]} mine={mine === label} onPress={() => press(label)} />
      ))}
      {all.length > max ? <RetroButton label="もっと！" a11y="スタンプを送った人をすべて見る" onPress={() => router.push(`/reactions/${event.id}`)} style={{ height: STAMP + 4 }} /> : null}
    </View>
  );
}
