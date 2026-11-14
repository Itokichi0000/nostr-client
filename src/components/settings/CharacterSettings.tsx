// 設定 →「のろしくんと口調」：ゆるキャラ「のろしくん」を出すか、アプリの口調（ふつう・関西弁・武士・ギャル）
import { ScrollView, View } from "react-native";

import { MASCOT_MOODS, NoroshiKun } from "@/components/mascot/Mascot";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t, useLang } from "@/i18n";
import { usePrefs } from "@/lib/prefs";
import { APP_TONES } from "@/lib/tone";
import { Block, Card, ChoiceRow, SwitchRow } from "./parts";

export function CharacterSettings() {
  const mascot = usePrefs((s) => s.mascot);
  const setMascot = usePrefs((s) => s.setMascot);
  const tone = usePrefs((s) => s.appTone);
  const setTone = usePrefs((s) => s.setAppTone);
  // 口調は日本語の画面だけ（英語のときは選ばせず、わけを出す）
  const english = useLang() === "en";

  return (
    <>
      <Card title={t("のろしくん")}>
        <SwitchRow label={t("のろしくんを出す")} hint={t("空の画面・読み込み中・エラーの画面に出ます")} value={mascot} onChange={setMascot} />
        <Block>
          {/* 表情の見本（横にすべらせる） */}
          <ScrollView
            horizontal
            scrollsToTop={false}
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, flexShrink: 0, opacity: mascot ? 1 : 0.4 }}
            contentContainerStyle={{ gap: 8 }}
            accessibilityLabel={t("のろしくんの表情")}
          >
            {MASCOT_MOODS.map((m) => (
              <View key={m.id} className="items-center gap-[2px] rounded-[14px] bg-chip px-[6px] py-[6px]">
                <NoroshiKun mood={m.id} size={56} />
                <Txt tone="sub" className="text-[11px]">
                  {t(m.label)}
                </Txt>
              </View>
            ))}
          </ScrollView>
        </Block>
      </Card>
      {english ? (
        <Card title={t("アプリの口調")}>
          <Block>
            <Txt tone="sub" className="text-[13px] leading-[19px]">
              {t("口調（関西弁・武士・ギャル）は、日本語の画面のときだけ使えます。")}
            </Txt>
          </Block>
        </Card>
      ) : (
        <Card title={t("アプリの口調")} footer={t("変わるのは、知らせ・空の画面・読み込み・エラーの文と、よく出るボタンだけです。投稿の文は変わりません。")}>
          <ChoiceRow
            label={t("口調")}
            title={t("アプリの口調")}
            options={APP_TONES.map((tone) => ({ id: tone.id, label: t(tone.label), desc: tone.id === "normal" ? t("いつもの言い方です") : t("例：「送りました」→「{sample}」", { sample: tone.sample }) }))}
            value={tone}
            onChange={(id) => {
              setTone(id);
              // 選んだ口調で、知らせを 1 つ試しに出す
              toast(t("保存しました"));
            }}
          />
        </Card>
      )}
    </>
  );
}
