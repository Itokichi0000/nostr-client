// 使い方（/help）。左上の Noroshi（解説サイトをまだ上げていないとき）とメニューから開く。
// 文は src/help/guide.json（はじめてのガイド・Nostr に置く解説サイトと同じ）
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { StepArt } from "@/components/onboarding/Onboarding";
import { ScreenFrame } from "@/components/ScreenFrame";
import { BodyText, Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { guideText, helpSiteUrl } from "@/lib/help";
import { goBack } from "@/lib/nav";
import { openUrl } from "@/lib/openUrl";

export default function HelpScreen() {
  const site = helpSiteUrl();
  const GUIDE = guideText();
  return (
    <ScreenFrame tone="page">
      <Window title={t("使い方")} onClose={goBack}>
        <ScrollView className="bg-page" contentContainerStyle={{ padding: 16, paddingBottom: 36, gap: 14, width: "100%", maxWidth: 640, alignSelf: "center" }}>
          <View className="gap-[6px]">
            <Txt round accessibilityRole="header" className="text-[22px]">
              {GUIDE.title}
            </Txt>
            <BodyText size="sm">{GUIDE.lead}</BodyText>
          </View>
          {site ? <Button icon="globe" label={t("Web の解説サイトを開く（nsite）")} onPress={() => openUrl(site)} /> : null}
          {GUIDE.steps.map((s) => (
            <View key={s.title} className="flex-row items-center gap-[12px] rounded-[18px] bg-panel px-[12px] py-[12px]">
              <StepArt step={s} size={44} />
              <View className="flex-1 gap-[4px]">
                <Txt round className="text-[15px]">
                  {s.title}
                </Txt>
                <BodyText size="sm">{s.body}</BodyText>
              </View>
            </View>
          ))}
          <Txt round accessibilityRole="header" className="mt-[8px] text-[17px]">
            {t("よくある質問")}
          </Txt>
          {GUIDE.faq.map((f) => (
            <View key={f.q} className="gap-[4px] rounded-[16px] bg-panel px-[14px] py-[12px]">
              <Txt className="text-[14px] font-bold">{f.q}</Txt>
              <BodyText size="sm">{f.a}</BodyText>
            </View>
          ))}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
