import { ActivityIndicator, View } from "react-native";

import { useSay } from "@/lib/tone";
import { useTheme } from "@/theme/ThemeProvider";
import { Enter } from "./Enter";
import { Txt } from "./Txt";
import { t } from "@/i18n";

/** すぐ読み終わるときに、くるくるが一瞬だけ光って見えないよう、少し待ってからふわっと出す */
const LOADING_DELAY_MS = 150;

/** 読み込み中の表示（くるくる＋小さな文字）。少し待ってからふわっと出る（すぐ終わる読み込みでちらつかない） */
export function Loading({ label = t("読み込み中"), className = "" }: { label?: string; className?: string }) {
  const { colors } = useTheme();
  // アプリの口調（設定）。表にある文だけを変える
  const shown = useSay()(label);
  return (
    <Enter playKey="loading" kind="fade" delay={LOADING_DELAY_MS}>
    <View className={`flex-row items-center gap-[8px] ${className}`} accessibilityLabel={shown}>
      <ActivityIndicator size="small" color={colors.accent} />
      <Txt tone="sub" className="text-[12px]">
        {shown}…
      </Txt>
    </View>
    </Enter>
  );
}
