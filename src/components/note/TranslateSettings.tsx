// 設定の「投稿の翻訳」：本文の下の「翻訳する」・自動で訳す・訳さない言葉（この端末だけ。src/lib/translatePrefs.ts）
import { Pressable, View } from "react-native";

import { getLang, t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import type { PostLang } from "@/lib/langDetect";
import { canTranslateOnDevice, languageName } from "@/lib/translate";
import { useTranslatePrefs } from "@/lib/translatePrefs";
import { Block, Card, SwitchRow } from "@/components/settings/parts";
import { Txt } from "@/components/Txt";

/** 訳さない言葉に選べる言葉（langDetect が見分けられるもの） */
const LANGS: PostLang[] = ["ja", "en", "zh", "ko", "es", "pt", "de", "fr", "ru"];

export function TranslateSettings() {
  const showLink = useTranslatePrefs((s) => s.showLink);
  const auto = useTranslatePrefs((s) => s.auto);
  const never = useTranslatePrefs((s) => s.never);
  const { setShowLink, setAuto, setNever } = useTranslatePrefs.getState();
  const onDevice = canTranslateOnDevice();
  const ui = getLang();
  return (
    <Card
      title={t("投稿の翻訳")}
      footer={
        onDevice
          ? t("自動で訳すのは、このブラウザの中で訳せるとき（Chrome など）だけです。本文はどこにも送りません。「翻訳する」を押したときも、この中で訳します")
          : t("この端末では、投稿をその場で訳せません。「翻訳する」を押すと Google 翻訳を開きます（そのとき本文が Google に送られます）。自動で訳すのは、端末の中で訳せるブラウザ（Chrome など）だけです")
      }
    >
      <SwitchRow
        icon="translate"
        label={t("本文の下に「翻訳する」を出す")}
        hint={t("画面の言葉と違う言葉の投稿に出します")}
        value={showLink}
        onChange={setShowLink}
      />
      <SwitchRow
        icon="translate"
        label={t("ほかの言葉の投稿を自動で訳す")}
        hint={onDevice ? t("見えている投稿だけを、端末の中で訳します") : t("この端末では使えません")}
        value={auto && onDevice}
        disabled={!onDevice}
        onChange={setAuto}
      />
      <Block>
        <Txt className="text-[14px] font-bold">{t("訳さない言葉")}</Txt>
        <Txt tone="sub" className="text-[12px] leading-[17px]">
          {t("読める言葉を選ぶと、その言葉の投稿には「翻訳する」を出さず、自動でも訳しません")}
        </Txt>
        <View className="flex-row flex-wrap gap-[8px]">
          {LANGS.filter((l) => l !== ui).map((l) => {
            const on = never.includes(l);
            const name = languageName(l);
            return (
              <Pressable
                key={l}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                aria-checked={on}
                accessibilityLabel={t("訳さない言葉：{lang}", { lang: name })}
                hitSlop={4}
                onPress={() => {
                  feedback.tap();
                  setNever(l, !on);
                }}
                className={`rounded-full px-[12px] py-[6px] ${on ? "bg-accent" : "bg-chip"}`}
              >
                <Txt tone={on ? "panel" : "fg"} className="text-[13px] font-bold">
                  {name}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      </Block>
    </Card>
  );
}
