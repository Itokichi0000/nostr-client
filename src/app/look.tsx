// 設定 → 色と投稿の見た目。上に見本（本物の部品で描いた投稿とリポスト）、下に選び方
// （デザインを見本の絵で選ぶ → 画面ごとの見た目（シンプル・デザインに合わせる）→ 明るさ・メインの色 → 線の太さ・カードの色（ポップの仲間だけ）→ 人のプロフィールの形）。
// 選ぶと見本がその場で変わるので、見比べながら選べる
import { ScrollView, useWindowDimensions, View } from "react-native";

import { ScreenFrame } from "@/components/ScreenFrame";
import { LookPreview } from "@/components/settings/LookPreview";
import { AreaStyleChoices, BrightnessChoice, MainColorChoice, PopChoices, SectionHead, SkinGallery } from "@/components/settings/LookPickers";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import type { ProfileLayoutPref as ProfileLayoutPrefId } from "@/lib/profileLayout";
import { LayoutPicker } from "@/components/profile/LayoutThumbs";
import { t } from "@/i18n";

/** 人のプロフィールを、本人が選んだ形で見るか、いつも同じ形で見るか */
function ProfileLayoutPref() {
  const value = usePrefs((s) => s.profileLayout);
  return <LayoutPicker<ProfileLayoutPrefId> label={t("人のプロフィールの形")} value={value} onChange={(v) => usePrefs.getState().setProfileLayout(v)} withOwner />;
}

function Divider() {
  return <View className="mx-[16px] mt-[18px] h-px bg-line" />;
}

export default function LookScreen() {
  const { height } = useWindowDimensions();
  return (
    <ScreenFrame>
      <Window title={t("色と投稿の見た目")} onClose={goBack}>
        {/* 見本は上に置いたまま（選び方だけを動かす）。高すぎると選び方が見えないので、画面の 4 割ほどまで */}
        <View className="border-b border-line bg-page" style={{ maxHeight: Math.max(240, height * 0.4) }}>
          <ScrollView>
            <LookPreview />
          </ScrollView>
        </View>
        <ScrollView className="bg-panel" contentContainerStyle={{ paddingBottom: 32 }}>
          <SectionHead title={t("デザイン")} icon="sliders" />
          <SkinGallery />
          <Divider />
          {/* 画面ごとに、着せ替えの飾り（太い線・ずらした影）を使うか選ぶ（theme/uiStyle.ts） */}
          <SectionHead title={t("画面ごとの見た目")} icon="grid" />
          <AreaStyleChoices />
          <Divider />
          <SectionHead title={t("色と線")} icon="flame" />
          <BrightnessChoice />
          <MainColorChoice />
          <PopChoices />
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
