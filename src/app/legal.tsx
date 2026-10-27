// 利用規約・プライバシーポリシーを読む画面（/legal?doc=terms|privacy）。ログインの前（同意の画面）からも、設定からも開く
import { useLocalSearchParams } from "expo-router";
import { ScrollView, View } from "react-native";

import { ScreenFrame } from "@/components/ScreenFrame";
import { BodyText, Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { LEGAL, type LegalDoc } from "@/lib/terms";

export default function LegalScreen() {
  const { doc } = useLocalSearchParams<{ doc?: string }>();
  const which: LegalDoc = doc === "privacy" ? "privacy" : "terms";
  const text = LEGAL[which];
  return (
    <ScreenFrame>
      <Window title={text.title} onClose={goBack}>
        <ScrollView className="bg-page" contentContainerStyle={{ padding: 18, paddingBottom: 32, gap: 16 }}>
          <View className="gap-[6px]">
            <Txt round accessibilityRole="header" className="text-[22px]">
              {text.title}
            </Txt>
            <Txt tone="sub" className="text-[12px]">
              最終更新：{LEGAL.updated}
            </Txt>
          </View>
          <BodyText size="sm">{text.lead}</BodyText>
          {text.sections.map((s) => (
            <View key={s.h} className="gap-[8px] rounded-[16px] bg-panel px-[14px] py-[12px]">
              <Txt round className="text-[15px]">
                {s.h}
              </Txt>
              {s.p.map((p) => (
                <BodyText key={p} size="sm">
                  {p}
                </BodyText>
              ))}
            </View>
          ))}
          {LEGAL.contact ? (
            <BodyText size="sm" selectable>
              連絡先：{LEGAL.contact}
            </BodyText>
          ) : null}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
