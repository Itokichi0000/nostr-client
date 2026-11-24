// ログインの前に 1 回だけ出す、利用規約・プライバシーポリシーへの同意（lib/terms.ts）
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { acceptTerms, type LegalDoc } from "@/lib/terms";
import { t } from "@/i18n";

// 文は出すときに t() で訳す
const POINTS: { icon: IconName; text: string }[] = [
  // i18n-ignore
  { icon: "flag", text: "違法な内容・嫌がらせ・スパムなど、不快な投稿や悪質な利用は許しません。見かけたら投稿の「⋯」から通報・ミュートできます" },
  // i18n-ignore
  { icon: "globe", text: "投稿は世界中のリレーに公開され、削除を頼んでも完全には消えないことがあります" },
  // i18n-ignore
  { icon: "key", text: "アカウントは秘密鍵そのものです。失くすと、だれにも取り戻せません" },
];

function DocLink({ doc, label }: { doc: LegalDoc; label: string }) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => router.push({ pathname: "/legal", params: { doc } })}
      hitSlop={6}
      className="flex-row items-center gap-[4px]"
    >
      {/* 淡いオレンジの地の上では、オレンジの文字は薄くて読みにくい。文字は濃く、矢印だけアクセントの色に */}
      <Txt tone="fg" className="text-[13px] font-bold underline">
        {label}
      </Txt>
      <Icon name="chevron-right" size={14} tone="accent" />
    </Pressable>
  );
}

export function TermsGate() {
  return (
    <View className="mx-[16px] my-[6px] gap-[12px] rounded-[18px] border border-accent bg-soft p-[16px]">
      <Txt round accessibilityRole="header" className="text-[17px]">
        {t("はじめる前に")}
      </Txt>
      {POINTS.map((p) => (
        <View key={p.icon} className="flex-row items-start gap-[10px]">
          <View className="pt-[2px]">
            <Icon name={p.icon} size={16} tone="accent" />
          </View>
          <Txt className="flex-1 text-[13px] leading-[20px]">{t(p.text)}</Txt>
        </View>
      ))}
      <View className="flex-row flex-wrap gap-x-[16px] gap-y-[6px] pt-[2px]">
        <DocLink doc="terms" label={t("利用規約を読む")} />
        <DocLink doc="privacy" label={t("プライバシーポリシーを読む")} />
      </View>
      <View className="flex-row pt-[4px]">
        <Button
          icon="check"
          label={t("同意して始める")}
          variant="primary"
          onPress={() => {
            feedback.tap();
            acceptTerms();
          }}
        />
      </View>
    </View>
  );
}
