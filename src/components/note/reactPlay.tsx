// 反応の遊び機能（react4）のうち、投稿のメニューから開くもの：
// - 合いの手（chimeIn。初期オン）：リアクションを選ぶところの上に、文字のリアクションの定型の並び（「わかる」「それな」など）。
//   並びは 設定 →「遊び機能」の細かい設定で変えられる（lib/play/opts.ts の chimeIn.list）。送るのはふつうの kind 7（中身がその文字）
// - 連打リアクション（rapidReact。初期オフ）：投稿の「⋯」→「そのほか」→「連打する」。押した回数を数え、1 つの kind 7 に
//   独自タグ ["noroshi-count", 回数]（1〜100。lib/play/reactMath.ts）を付けて送る。ほかのアプリでは、ふつうの 1 つのリアクション
import { playSettingsParams } from "@/lib/play/features";
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { getPlayOpt, usePlayOpt } from "@/lib/play/opts";
import { cleanChimes, DEFAULT_CHIMES, RAPID_MAX, rapidTag } from "@/lib/play/reactMath";
import { usePrefs } from "@/lib/prefs";
import { markFailed } from "@/lib/reactionFx";
import { reactTo, unreact } from "@/nostr/actions";
import { reactionLabel, useStatsStore } from "@/nostr/stats";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "../Button";
import { Kick } from "../Flair";
import { Icon } from "../icons/Icon";
import { MOTION, Squish } from "../motion";
import { closeSheet, openSheet, type SheetItem } from "../overlay/ActionSheet";
import { Txt } from "../Txt";
import { runAction } from "./noteMenu";
import { glyphLabel, ReactionGlyph } from "./ReactionChips";

/** 設定に覚えた合いの手の並び（なければはじめの並び） */
export function useChimes(): string[] {
  const saved = usePlayOpt<string[]>("chimeIn", "list", DEFAULT_CHIMES);
  const list = cleanChimes(saved);
  return list.length > 0 ? list : DEFAULT_CHIMES;
}

export const chimesNow = (): string[] => {
  const list = cleanChimes(getPlayOpt<string[]>("chimeIn", "list", DEFAULT_CHIMES));
  return list.length > 0 ? list : DEFAULT_CHIMES;
};

/** リアクションを選ぶところの上に出す、合いの手の並び。selected：もう付けている中身 */
export function ChimeRow({ selected, onPick }: { selected: string[]; onPick: (text: string) => void }) {
  const chimes = useChimes();
  const { colors } = useTheme();
  return (
    <View className="flex-row items-center gap-[6px] pb-[8px]">
      <Txt tone="sub" className="text-[11.5px]" numberOfLines={1} style={{ flexShrink: 0 }}>
        {t("合いの手")}
      </Txt>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ gap: 6, paddingRight: 4, paddingBottom: 2 }}>
        {chimes.map((text) => {
          const on = selected.includes(text);
          return (
            <Squish
              key={text}
              accessibilityRole="button"
              accessibilityLabel={on ? t("合いの手「{text}」を取り消す", { text }) : t("合いの手「{text}」を送る", { text })}
              accessibilityState={{ selected: on }}
              to={MOTION.pressIcon}
              hitSlop={3}
              onPress={() => onPick(text)}
            >
              <View
                className="flex-row items-center rounded-full px-[11px]"
                style={{
                  height: 32,
                  backgroundColor: on ? colors.soft : colors.chip,
                }}
              >
                <Txt className="text-[13px] font-bold" style={{ color: on ? colors.accent : colors.fg }} maxFontSizeMultiplier={1.2}>
                  {text}
                </Txt>
              </View>
            </Squish>
          );
        })}
      </ScrollView>
      <Squish
        accessibilityRole="button"
        accessibilityLabel={t("合いの手の並びを変える")}
        hitSlop={8}
        to={MOTION.pressIcon}
        onPress={() => {
          closeSheet();
          router.push({ pathname: "/settings", params: playSettingsParams("chimeIn") });
        }}
      >
        {/* 押せる部品とわかるよう、丸い地に載せる（並びを変える設定へ移る） */}
        <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-chip">
          <Icon name="sliders" size={15} tone="sub" />
        </View>
      </Squish>
    </View>
  );
}

// ── 連打リアクション ────────────────────────────────────────

/** 「そのほか」に足す 1 行 */
export function rapidItem(event: NDKEvent): SheetItem {
  return { label: t("連打する"), icon: "heart", hint: t("押した回数を 1 つのリアクションにまとめて送ります"), onPress: () => openRapidPad(event) };
}

/** 連打のシートを開く */
export function openRapidPad(event: NDKEvent) {
  openSheet({ title: t("連打リアクション"), header: <RapidPad event={event} />, items: [] });
}

/** 送る：もう同じ中身を付けていたら、それを取り消してから回数つきで付け直す */
async function sendRapid(event: NDKEvent, content: string, taps: number, url?: string) {
  const label = reactionLabel(content);
  const mine = useStatsStore.getState().byId[event.id]?.mine ?? {};
  if (Object.hasOwn(mine, label)) await unreact(event, label);
  const code = content.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
  await reactTo(event, content, code && url ? { shortcode: code, url } : undefined, [rapidTag(taps)]);
}

function RapidPad({ event }: { event: NDKEvent }) {
  // 送るのは「よく使う」の先頭（＋ の長押しで送るものと同じ。設定で選べる）
  const quick = usePrefs((p) => p.quickReaction);
  const shown = quick.label === "+" ? "❤️" : glyphLabel(quick.label);
  const [taps, setTaps] = useState(0);
  const tap = () => {
    if (taps >= RAPID_MAX) return feedback.error();
    feedback.tap();
    setTaps((n) => Math.min(RAPID_MAX, n + 1));
  };
  const send = () => {
    if (taps === 0) return;
    closeSheet();
    feedback.pop(true);
    // 届かなかったらわけを出して、＋ のボタンを小さく揺らす（ほかのリアクションと同じ）
    runAction(() => sendRapid(event, quick.label, taps, quick.url), t("{emoji} ×{n} を送りました", { emoji: shown, n: taps }), undefined, {
      onFail: () => markFailed(event.id, "react"),
    });
  };
  return (
    <View className="items-center gap-[12px] pb-[6px]">
      <Txt tone="sub" className="text-center text-[12px] leading-[18px]">
        {t("押した回数を 1 つのリアクションにまとめて送ります（{max} 回まで。ほかのアプリでは 1 つに見えます）", { max: RAPID_MAX })}
      </Txt>
      <Kick fire={taps} kind="bump">
        <Squish
          testID="rapid-pad"
          accessibilityRole="button"
          accessibilityLabel={t("連打する（いま {n} 回）", { n: taps })}
          to={0.88}
          onPress={tap}
        >
          <View className="h-[108px] w-[108px] items-center justify-center rounded-full bg-soft">
            <ReactionGlyph label={shown} url={quick.url} size={52} />
          </View>
        </Squish>
      </Kick>
      <Txt round tone={taps > 0 ? "hot" : "sub"} className="text-[30px]" testID="rapid-count">
        ×{taps}
      </Txt>
      <View className="flex-row gap-[8px]">
        <Button label={t("やり直す")} icon="close" disabled={taps === 0} onPress={() => setTaps(0)} />
        <Button label={taps > 0 ? t("{n} 回ぶん送る", { n: taps }) : t("押してから送る")} icon="send" variant="primary" disabled={taps === 0} onPress={send} />
      </View>
    </View>
  );
}
