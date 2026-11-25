// 設定 → 色と投稿の見た目。上に見本（本物の部品で描いた投稿とリポスト）、下に選び方
// （投稿の並べ方とボタン → 明るさ・メインの色 → 人のプロフィールの形）。
// 選ぶと見本がその場で変わるので、見比べながら選べる
import { ScrollView, useWindowDimensions, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { ScreenFrame } from "@/components/ScreenFrame";
import { LookPreview } from "@/components/settings/LookPreview";
import { AreaStyleChoices, BrightnessChoice, MainColorChoice, SectionHead } from "@/components/settings/LookPickers";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import type { ProfileLayoutPref as ProfileLayoutPrefId } from "@/lib/profileLayout";
import { LayoutPicker } from "@/components/profile/LayoutThumbs";
import { useSvgId } from "@/lib/svgId";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

/** 人のプロフィールを、本人が選んだ形で見るか、いつも同じ形で見るか */
function ProfileLayoutPref() {
  const value = usePrefs((s) => s.profileLayout);
  return <LayoutPicker<ProfileLayoutPrefId> label={t("人のプロフィールの形")} value={value} onChange={(v) => usePrefs.getState().setProfileLayout(v)} withOwner />;
}

function Divider() {
  return <View className="mx-[16px] mt-[18px] h-px bg-line" />;
}

/** 見本の下の端をぼかす（2 つ目の見本が途中で切れているのを、壊れて見せず「続きがある」と見せる） */
function PreviewFade() {
  const { colors } = useTheme();
  const gid = useSvgId("look-fade");
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 28 }}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <Stop offset={0} stopColor={colors.page} stopOpacity={0} />
            <Stop offset={1} stopColor={colors.page} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width="100%" height="100%" fill={`url(#${gid})`} />
      </Svg>
    </View>
  );
}

export default function LookScreen() {
  const { height } = useWindowDimensions();
  return (
    <ScreenFrame>
      <Window title={t("色と投稿の見た目")} onClose={goBack}>
        {/* 見本は上に置いたまま（選び方だけを動かす）。高すぎると選び方が見えないので、画面の 4 割ほどまで */}
        <View className="border-b border-line bg-page" style={{ maxHeight: Math.max(240, height * 0.4) }}>
          {/* iPhone は scrollsToTop の ScrollView が 2 つあると、ステータスバーを押しても先頭に戻らない。戻すのは下の選び方だけ */}
          <ScrollView scrollsToTop={false}>
            <LookPreview />
          </ScrollView>
          <PreviewFade />
        </View>
        <ScrollView className="bg-panel" contentContainerStyle={{ paddingBottom: 32 }}>
          {/* 投稿の並べ方とボタン：区切り線のリスト（飾りなし）か、もちもちのカードか（theme/uiStyle.ts） */}
          <SectionHead title={t("投稿の見た目")} icon="grid" />
          <AreaStyleChoices />
          <Divider />
          <SectionHead title={t("色")} icon="flame" />
          <BrightnessChoice />
          <MainColorChoice />
          <Divider />
          <SectionHead title={t("人のプロフィールの形")} icon="user" />
          <View className="px-[16px]">
            <ProfileLayoutPref />
          </View>
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
