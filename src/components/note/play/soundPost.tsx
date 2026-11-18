// 効果音付き投稿の表示：本文の下に「♪ 効果音」の札。押すと鳴る。スレッドの主役として開いたときは、1 回だけ自動で鳴らす。
// 鳴らせるのは、アプリに入っている演出用の音だけ（lib/play/postPlay.ts の POST_SOUNDS。知らない名前の投稿には札を出さない）。
// 設定の「効果音」がオフなら鳴らさない（lib/feedback.ts の playSound）。一覧では、押すまで鳴らさない
import { useEffect, useMemo } from "react";
import { Platform, Pressable } from "react-native";

import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback, playSound } from "@/lib/feedback";
import { soundOf } from "@/lib/play/postPlay";
import { usePrefs } from "@/lib/prefs";
import { registerNotePlay, type NotePlayProps } from "./registry";

/** 自動で鳴らした投稿と時刻（同じ投稿を、続けて 2 回鳴らさない） */
let lastAuto = { id: "", at: 0 };
const AUTO_GAP_MS = 2500;

/**
 * 自動で鳴らしてよいか。ブラウザは、人がページを触る前に音を出せない（出そうとすると、エラーになるだけ）。
 * 触ったあとかどうかがわかるブラウザで、触ったあとのときだけ鳴らす
 */
function canAutoPlay(): boolean {
  if (Platform.OS !== "web") return true;
  const nav = (globalThis as { navigator?: { userActivation?: { hasBeenActive?: boolean } } }).navigator;
  return nav?.userActivation?.hasBeenActive === true;
}

function SoundBadge({ event, focus }: NotePlayProps) {
  const sound = useMemo(() => soundOf(event.tags), [event]);
  useEffect(() => {
    if (!focus || !sound || !event.id) return;
    const now = Date.now();
    if (lastAuto.id === event.id && now - lastAuto.at < AUTO_GAP_MS) return;
    if (!canAutoPlay()) return;
    lastAuto = { id: event.id, at: now };
    playSound(sound);
  }, [focus, sound, event.id]);
  if (!sound) return null;
  return (
    <Pressable
      testID="sound-badge"
      accessibilityRole="button"
      accessibilityLabel={t("効果音を鳴らす")}
      hitSlop={6}
      onPress={() => {
        feedback.tap();
        if (!usePrefs.getState().sound) {
          toast(t("効果音がオフになっています（設定でオンにすると鳴ります）"));
          return;
        }
        playSound(sound);
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="min-h-[28px] flex-row items-center gap-[5px] self-start rounded-full border border-line bg-chip px-[11px]"
    >
      <Txt tone="accent" className="text-[13px] font-bold" maxFontSizeMultiplier={1.3}>
        ♪
      </Txt>
      <Txt tone="sub" className="text-[11.5px] font-bold">
        {t("効果音")}
      </Txt>
    </Pressable>
  );
}

registerNotePlay({ id: "soundPost", flag: "soundPost", match: (event) => soundOf(event.tags) !== null, Badge: SoundBadge });
