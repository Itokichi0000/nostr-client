// 皆勤賞の人（公式アカウントだけ）：ラジオたいそう皆勤賞をもらった人の一覧と、おめでとう Zap。
// 贈るのは server/ の見張り番（npm run taiso）。sats はここから手で送る（アプリが「投稿で sats がもらえる」と約束しないため）
import { FlashList } from "@shopify/flash-list";
import { Image } from "expo-image";
import { router } from "expo-router";
import { View } from "react-native";

import badgeArt from "../../assets/badges/radio-taiso.png";
import { Button } from "@/components/Button";
import { ListGuard } from "@/components/ListGuard";
import { PersonRow } from "@/components/PersonRow";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { relativeTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { useAccount, useCanSign } from "@/nostr/account";
import { TAISO_DAYS, TAISO_OFFICIAL, useTaisoAwardees } from "@/nostr/taiso";
import { explainReadonly } from "@/components/note/noteMenu";
import { t } from "@/i18n";

export default function TaisoAwardsScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const { list, loading } = useTaisoAwardees();
  const official = !!me && me === TAISO_OFFICIAL;
  return (
    <ScreenFrame>
      <Window title={t("皆勤賞の人")} onClose={goBack}>
        {!TAISO_OFFICIAL || !official ? (
          <EmptyState title={t("公式アカウントの画面です")} body={t("皆勤賞を贈っている公式アカウントでログインすると、もらった人の一覧が出ます")} />
        ) : (
          <ListGuard>
            <FlashList
              maxItemsInRecyclePool={RECYCLE_POOL}
              data={list}
              keyExtractor={(a) => a.pubkey}
              ListHeaderComponent={
                <View className="flex-row items-center gap-[10px] border-b border-line px-[14px] py-[12px]">
                  <Image source={badgeArt} style={{ width: 48, height: 48 }} contentFit="contain" />
                  <Txt className="flex-1 text-[12.5px] leading-[18px]">
                    {t("朝に {days} 日続けて投稿し、ラジオたいそう皆勤賞をもらった人です（{n} 人）。⚡ から、おめでとうの Zap を送れます", { days: TAISO_DAYS, n: list.length })}
                  </Txt>
                </View>
              }
              renderItem={({ item }) => (
                <PersonRow
                  pubkey={item.pubkey}
                  sub={
                    <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
                      {t("{ago}にもらいました", { ago: relativeTime(item.at) })}
                    </Txt>
                  }
                  right={
                    <Button
                      size="sm"
                      icon="zap"
                      label="Zap"
                      accessibilityLabel={t("おめでとうの Zap を送る")}
                      onPress={canSign ? () => router.push({ pathname: "/zap", params: { pubkey: item.pubkey } }) : explainReadonly}
                    />
                  }
                />
              )}
              ListEmptyComponent={loading ? <SkeletonRows count={4} /> : <EmptyState title={t("まだだれも皆勤賞をもらっていません")} body={t("サーバーの見張り番（npm run taiso）が、続いた人に贈ります")} />}
            />
          </ListGuard>
        )}
      </Window>
    </ScreenFrame>
  );
}
