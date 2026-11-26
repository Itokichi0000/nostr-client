// プロフィールの「Zap」タブ：その人がもらった Zap を新しい順に（金額・送った人・ひとこと）。読むのは nostr/receivedZaps.ts
import { useProfileValue } from "@nostr-dev-kit/react";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router } from "expo-router";
import { useMemo, type ReactElement } from "react";
import { View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { ListGuard } from "@/components/ListGuard";
import { RowPress } from "@/components/motion";
import { BodyText, Txt } from "@/components/Txt";
import { displayName, formatNumber, relativeTime } from "@/lib/format";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { useMutedPubkeys } from "@/nostr/mute";
import { useReceivedZaps, type ReceivedZap } from "@/nostr/receivedZaps";
import { useListScrollTop } from "@/hooks/useListScrollTop";
import { t } from "@/i18n";

/** checked：受け取りのサーバーが書いた受領と確かめたか。確かめていないものの額は、だれでも書けるので出さない */
function ZapRow({ zap, checked }: { zap: ReceivedZap; checked: boolean }) {
  const profile = useProfileValue(zap.anon ? undefined : zap.sender);
  const name = zap.anon ? t("名前を出さない Zap") : displayName(profile, zap.sender);
  const open = () => {
    if (zap.eventId) router.push(`/thread/${zap.eventId}`);
    else if (!zap.anon) router.push(`/user/${zap.sender}`);
  };
  return (
    <RowPress
      accessibilityRole="button"
      accessibilityLabel={(checked ? t("{name} から {sats} sats", { name, sats: formatNumber(zap.sats) }) : t("{name} から（額は確かめていません）", { name })) + (zap.comment ? t("。{comment}", { comment: zap.comment }) : "")}
      onPress={open}
      className="flex-row gap-[10px] border-b border-line px-[14px] py-[11px]"
    >
      {zap.anon ? (
        <View className="h-[40px] w-[40px] items-center justify-center rounded-full bg-chip">
          <Icon name="eye-off" size={18} tone="sub" />
        </View>
      ) : (
        <Avatar pubkey={zap.sender} size={40} />
      )}
      <View className="flex-1 gap-[3px]">
        <View className="flex-row items-center gap-[6px]">
          <Txt className="shrink text-[14px] font-bold" numberOfLines={1}>
            {name}
          </Txt>
          <Txt tone="sub" className="text-[11.5px]">
            {relativeTime(zap.at)}
          </Txt>
        </View>
        {zap.comment ? (
          <BodyText numberOfLines={4}>
            {zap.comment}
          </BodyText>
        ) : null}
        {zap.eventId ? (
          <Txt tone="sub" className="text-[11.5px]">
            {t("投稿への Zap")}
          </Txt>
        ) : null}
      </View>
      <View className="flex-row items-center gap-[3px] self-start rounded-full bg-soft px-[9px] py-[4px]">
        <Icon name="zap-filled" size={13} tone={checked ? "accent" : "sub"} />
        <Txt round tone={checked ? "accent" : "sub"} className="text-[13.5px]">
          {checked ? formatNumber(zap.sats) : "?"}
        </Txt>
      </View>
    </RowPress>
  );
}

/** 「Zap」タブ（もらった Zap） */
export function ReceivedZaps({ pubkey, header }: { pubkey: string; header: ReactElement }) {
  const { zaps, eose, checked } = useReceivedZaps(pubkey);
  const muted = useMutedPubkeys();
  // ミュートした人からの Zap は出さない（名前を出さない Zap はだれのものかわからないので出す）
  const shown = useMemo(() => zaps.filter((z) => z.anon || !muted.has(z.sender)), [zaps, muted]);
  const total = shown.reduce((n, z) => n + z.sats, 0);
  // タブをもう一度押したら先頭へ（細かい動き）
  const listRef = useListScrollTop<FlashListRef<ReceivedZap>>();
  return (
    <View className="flex-1">
      <ListGuard>
        <FlashList
          ref={listRef}
          maxItemsInRecyclePool={RECYCLE_POOL}
          data={shown}
          extraData={checked}
          keyExtractor={(z) => z.id}
          ListHeaderComponent={
            <>
              {header}
              {shown.length > 0 ? (
                <View className="gap-[2px] border-b border-line px-[14px] py-[9px]">
                  <View className="flex-row items-center gap-[6px]">
                    <Icon name="zap-filled" size={15} tone="accent" />
                    <Txt className="shrink text-[13px] font-bold">
                      {checked ? t("もらった Zap {n} 件 · {sats} sats", { n: formatNumber(shown.length), sats: formatNumber(total) }) : t("もらった Zap {n} 件", { n: formatNumber(shown.length) })}
                    </Txt>
                  </View>
                  <Txt tone="sub" className="text-[11px]">
                    {checked
                      ? t("受け取りのサーバーが知らせた Zap だけを出しています")
                      : t("受け取りのサーバーに確かめられないので、額は出していません（だれでも書ける知らせのため）")}
                  </Txt>
                </View>
              ) : null}
            </>
          }
          renderItem={({ item }) => <ZapRow zap={item} checked={checked} />}
          ListEmptyComponent={
            <View className="p-[14px]">
              {eose ? (
                <Txt tone="sub" className="text-[12px]">
                  {t("もらった Zap はまだありません")}
                </Txt>
              ) : (
                <Loading />
              )}
            </View>
          }
        />
      </ListGuard>
    </View>
  );
}
