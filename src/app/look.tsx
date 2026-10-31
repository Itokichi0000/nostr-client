// 設定 → 見た目 → 投稿の見た目。上に見本（本物の部品で描いた投稿とリポスト）、下に選び方。
// 選ぶと見本がその場で変わるので、見比べながら選べる
import { ScrollView, useWindowDimensions, View } from "react-native";

import { Txt } from "@/components/Txt";
import { ScreenFrame } from "@/components/ScreenFrame";
import { LookPreview } from "@/components/settings/LookPreview";
import { PostLookChoices, StoryRingPicker } from "@/components/settings/LookPickers";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import type { ProfileLayoutPref as ProfileLayoutPrefId } from "@/lib/profileLayout";
import { LayoutPicker } from "@/components/profile/LayoutThumbs";

/** 人のプロフィールを、本人が選んだ形で見るか、いつも同じ形で見るか */
function ProfileLayoutPref() {
  const value = usePrefs((s) => s.profileLayout);
  return <LayoutPicker<ProfileLayoutPrefId> label="人のプロフィールの形" value={value} onChange={(v) => usePrefs.getState().setProfileLayout(v)} withOwner />;
}

export default function LookScreen() {
  const { height } = useWindowDimensions();
  return (
    <ScreenFrame>
      <Window title="投稿の見た目" onClose={goBack}>
        {/* 見本は上に置いたまま（選び方だけを動かす）。高すぎると選び方が見えないので、画面の 4 割ほどまで */}
        <View className="border-b border-line bg-page" style={{ maxHeight: Math.max(240, height * 0.42) }}>
          <ScrollView>
            <LookPreview />
          </ScrollView>
        </View>
        <ScrollView className="bg-panel" contentContainerStyle={{ paddingTop: 6, paddingBottom: 32 }}>
          <PostLookChoices />
          <View className="mx-[16px] mb-[4px] mt-[10px] h-px bg-line" />
          <Txt round accessibilityRole="header" className="px-[16px] pb-[6px] pt-[10px] text-[15px]">
           Kemuri（ストーリー）の輪
          </Txt>
          <StoryRingPicker />
          <View className="mx-[16px] mb-[4px] mt-[10px] h-px bg-line" />
          <Txt round accessibilityRole="header" className="px-[16px] pb-[6px] pt-[10px] text-[15px]">
            人のプロフィールの形
          </Txt>
          <View className="px-[16px]">
            <ProfileLayoutPref />
          </View>
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
