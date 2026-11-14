// のろしくんを画面に出す部品：空の画面（ひとことの吹き出しつき）と、読み込み中（小さく横に）。
// 設定「のろしくんを出す」がオフなら何も描かない。一覧の行の中には置かない（1 つの画面に 1 人）
import { useState } from "react";
import { View } from "react-native";

import { t } from "@/i18n";
import { usePrefs } from "@/lib/prefs";
import { Txt } from "../Txt";
import { MascotSway } from "./MascotSway";
import { pickMascotLine, type MascotScene } from "./mascotLines";
import { NoroshiKun } from "./NoroshiKun";

export { NoroshiKun, MASCOT_MOODS, type MascotMood } from "./NoroshiKun";
export { sceneOfTitle, type MascotScene } from "./mascotLines";

/** のろしくんを出すか（設定） */
export function useMascotOn(): boolean {
  return usePrefs((s) => s.mascot);
}

/** ひとことの吹き出し（下に小さなしっぽ） */
function Bubble({ text }: { text: string }) {
  return (
    <View className="items-center">
      <View className="max-w-[260px] rounded-[16px] border border-line bg-panel px-[12px] py-[6px]">
        <Txt className="text-center text-[12.5px] leading-[18px]">{text}</Txt>
      </View>
      <View className="h-[9px] w-[9px] border-b border-r border-line bg-panel" style={{ marginTop: -5, transform: [{ rotate: "45deg" }] }} />
    </View>
  );
}

/** 空の画面のいちばん上：ひとことの吹き出しと、ゆれるのろしくん */
export function MascotEmpty({ scene }: { scene: MascotScene }) {
  const on = useMascotOn();
  const tone = usePrefs((s) => s.appTone);
  // 出すたびにランダム（口調を変えても同じ番目のひとこと）
  const [seed] = useState(Math.random);
  if (!on) return null;
  const { line, mood } = pickMascotLine(scene, tone, seed);
  return (
    <View className="items-center gap-[2px]" accessibilityLabel={t("のろしくん：{line}", { line })}>
      <Bubble text={line} />
      <MascotSway>
        <NoroshiKun mood={mood} size={84} />
      </MascotSway>
    </View>
  );
}

/** 読み込み中の影のそばに小さく：のろしくんとひとこと */
export function MascotLoading() {
  const on = useMascotOn();
  const tone = usePrefs((s) => s.appTone);
  const [seed] = useState(Math.random);
  if (!on) return null;
  const { line, mood } = pickMascotLine("loading", tone, seed);
  return (
    <View className="flex-row items-center justify-center gap-[8px] px-[14px] pt-[12px]" accessibilityLabel={t("のろしくん：{line}", { line })}>
      <MascotSway>
        <NoroshiKun mood={mood} size={40} />
      </MascotSway>
      <Txt tone="sub" className="text-[12.5px]">
        {line}
      </Txt>
    </View>
  );
}
