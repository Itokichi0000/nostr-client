// 見出しの右の「＋ 作る」。見出しの右の枠は幅が決まっている（Window の w-[64px]）ので、
// 文字を大きくする設定（Dynamic Type）では「作る」が入らず「作…」と切れていた。大きい文字のときは ＋ の絵だけにする（読み上げは同じ）
import { useWindowDimensions } from "react-native";

import { t } from "@/i18n";
import { Button } from "./Button";

export function HeaderCreateButton({ a11y, onPress }: { a11y: string; onPress: () => void }) {
  const { fontScale } = useWindowDimensions();
  return (
    <Button
      size="sm"
      variant="primary"
      icon="plus"
      label={fontScale > 1.15 ? "" : t("作る")}
      accessibilityLabel={a11y}
      compact
      maxFontSizeMultiplier={1.1}
      hitSlop={6}
      onPress={onPress}
    />
  );
}
