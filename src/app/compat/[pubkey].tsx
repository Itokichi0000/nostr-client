// 相性チェック（遊び機能 compat。初期オフ）：人のプロフィールの「⋯」→「そのほか…」から開く。
// 共通のフォロー・共通のタグ・やりとりの数から相性（%）を出す（nostr/compatData.ts・lib/play/collectMath.ts の compatScore）。
// 結果は自分の画面に出すだけで、相手にもリレーにも何も送らない
import { useProfileValue } from "@nostr-dev-kit/react";
import { useLocalSearchParams } from "expo-router";
import { ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { PlayOff } from "@/components/collect/PlayOff";
import { Icon } from "@/components/icons/Icon";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { isHex64 } from "@/lib/nip19Safe";
import { usePlay } from "@/lib/play/flags";
import { useAccount } from "@/nostr/account";
import { useCompat } from "@/nostr/compatData";
import { useTheme } from "@/theme/ThemeProvider";

function Part({ label, value, max }: { label: string; value: number; max: number }) {
  const { colors } = useTheme();
  return (
    <View className="gap-[4px]">
      <View className="flex-row justify-between">
        <Txt className="text-[13px]">{label}</Txt>
        <Txt tone="sub" className="text-[12px]">
          {Math.round(value)} / {max}
        </Txt>
      </View>
      <View className="h-[8px] overflow-hidden rounded-full bg-chip">
        <View style={{ width: `${Math.round((value / max) * 100)}%`, height: "100%", backgroundColor: colors.accent }} />
      </View>
    </View>
  );
}

/** 相性の数に合わせたひとこと */
function verdict(score: number): string {
  if (score >= 80) return t("焚き火を囲む仲間");
  if (score >= 55) return t("話が合いそう");
  if (score >= 30) return t("ご近所さん");
  if (score >= 10) return t("これから知り合う人");
  return t("まだ遠くの丘の人");
}

export default function CompatScreen() {
  const params = useLocalSearchParams<{ pubkey?: string }>();
  const them = isHex64(params.pubkey) ? params.pubkey : undefined;
  const on = usePlay("compat");
  const me = useAccount((s) => s.pubkey);
  const profile = useProfileValue(them);
  const result = useCompat(me, them, on);
  const name = them ? displayName(profile, them) : "";
  return (
    <ScreenFrame>
      <Window title={t("相性チェック")} onClose={goBack}>
        {!on ? (
          <PlayOff name={t("相性チェック")} />
        ) : !them || !me || them === me ? (
          <EmptyState title={t("この人とは比べられません")} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 18, gap: 16, maxWidth: 560, width: "100%", alignSelf: "center" }}>
            <View className="flex-row items-center justify-center gap-[14px]">
              <Avatar pubkey={me} size={56} />
              <Icon name="heart" size={22} tone="hot" />
              <Avatar pubkey={them} size={56} />
            </View>
            {!result ? (
              <SkeletonRows count={2} />
            ) : (
              <>
                <View className="items-center gap-[4px]">
                  <Txt round testID="compat-score" className="text-[48px] font-bold leading-[54px]" maxFontSizeMultiplier={1.2}>
                    {result.score}%
                  </Txt>
                  <Txt round className="text-[16px] font-bold">
                    {verdict(result.score)}
                  </Txt>
                  <Txt tone="sub" className="text-center text-[12.5px]">
                    {t("{name} との相性", { name })}
                  </Txt>
                </View>
                <View className="gap-[12px] rounded-[18px] bg-panel px-[14px] py-[14px]">
                  <Part label={t("共通のフォロー（{n} 人）", { n: result.commonFollows })} value={result.parts.follows} max={40} />
                  <Part label={t("共通のタグ（{n} 個）", { n: result.commonTags.length })} value={result.parts.tags} max={30} />
                  <Part label={t("やりとり")} value={result.parts.talk} max={30} />
                </View>
                {result.commonTags.length > 0 ? (
                  <View className="flex-row flex-wrap gap-[6px]">
                    {result.commonTags.map((tag) => (
                      <View key={tag} className="rounded-full bg-chip px-[10px] py-[4px]">
                        <Txt className="text-[12.5px]">#{tag}</Txt>
                      </View>
                    ))}
                  </View>
                ) : null}
              </>
            )}
            <Txt tone="sub" className="text-center text-[11.5px] leading-[17px]">
              {t("最近の投稿・リアクション（それぞれ 200 件まで）とフォロー一覧から数えます。結果は自分にだけ見え、相手には何も送りません")}
            </Txt>
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
