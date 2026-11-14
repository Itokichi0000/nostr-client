// はじめの画面の言葉の切り替え（English / 日本語）。端末の言葉から決めた言葉が合っていないときに、すぐ変えられるように。
// 押すと設定（prefs.language）を変え、画面を根元から描き直す（_layout.tsx）
import { Pressable, View } from "react-native";

import { Txt } from "@/components/Txt";
import { t, useLang, type Lang } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";

/** 言葉の名前は、その言葉のまま出す（訳さない） */
const CHOICES: { lang: Lang; label: string }[] = [
  { lang: "en", label: "English" },
  { lang: "ja", label: "日本語" }, // i18n-ignore
];

export function LanguageSwitch() {
  const lang = useLang();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t("表示する言葉")} className="flex-row items-center rounded-full border border-line bg-panel p-[3px]">
      {CHOICES.map((c) => {
        const on = c.lang === lang;
        return (
          <Pressable
            key={c.lang}
            accessibilityRole="radio"
            accessibilityLabel={c.label}
            accessibilityState={{ checked: on }}
            aria-checked={on}
            hitSlop={4}
            onPress={() => {
              if (on) return;
              feedback.tap();
              usePrefs.getState().setLanguage(c.lang);
            }}
            className={`rounded-full px-[11px] py-[4px] ${on ? "bg-accent" : ""}`}
          >
            <Txt tone={on ? "panel" : "sub"} className="text-[12px] font-bold" maxFontSizeMultiplier={1.2}>
              {c.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}
