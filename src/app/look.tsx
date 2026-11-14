// 設定 → 見た目 → 色と投稿の見た目。上に見本（本物の部品で描いた投稿とリポスト）、下に選び方
// （デザインを絵で選ぶ → 色のテーマ・明るさ・アクセントの色 → 細かく選ぶ → Kemuri の輪 → 人のプロフィールの形）。
// 選ぶと見本がその場で変わるので、見比べながら選べる
import { ScrollView, useWindowDimensions, View } from "react-native";

import { ScreenFrame } from "@/components/ScreenFrame";
import { LookPreview } from "@/components/settings/LookPreview";
import { ColorChoices, FineChoices, LookGallery, SectionHead, StoryRingPicker } from "@/components/settings/LookPickers";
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
        <ScrollView className="bg-panel" contentContainerStyle={{ paddingTop: 2, paddingBottom: 32 }}>
          <LookGallery />
          <Divider />
          <ColorChoices />
          <Divider />
          <FineChoices />
          <Divider />
          <SectionHead title={t("Kemuri（ストーリー）の輪")} icon="flame" />
          <StoryRingPicker />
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
