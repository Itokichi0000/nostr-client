// エラーの画面（app/_layout.tsx の ErrorBoundary）：のろしくんが土下座して「すみません…」。
// エラーの画面はテーマ（ThemeProvider）の外で出るので、Txt・className を使わず標準の Text と決まった色で描く。ゆらさない（動きのある部品を置かない）
import { Text, View } from "react-native";

import { t } from "@/i18n";
import { usePrefs } from "@/lib/prefs";
import { sayIn } from "@/lib/tone";
import { THEMES } from "@/theme/themes";
import { NoroshiKun } from "./NoroshiKun";

export function ErrorMascot() {
  const on = usePrefs((s) => s.mascot);
  const tone = usePrefs((s) => s.appTone);
  if (!on) return null;
  const { colors } = THEMES.light;
  const sorry = sayIn(tone, t("すみません…"));
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginTop: 14 }} accessibilityLabel={t("のろしくん（土下座）：{text}", { text: sorry })}>
      <NoroshiKun mood="dogeza" size={92} />
      <View style={{ flex: 1, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 }}>
        <Text style={{ color: colors.fg, fontSize: 17, fontWeight: "bold" }}>{sorry}</Text>
      </View>
    </View>
  );
}
