// 投稿画面の上のほう：下書き・予約の一覧への近道と、投稿するアカウントの行（いくつかあれば押して切り替える）
import type { NDKUserProfile } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { Squish } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { displayName } from "@/lib/format";
import { SIGNER_LABEL, type SignerMode } from "@/nostr/account";

/** 下書き・予約がたまっているときの近道（新しい投稿で、まだ何も打っていないときだけ出す） */
export function DraftShortcuts({ draftCount, scheduledCount }: { draftCount: number; scheduledCount: number }) {
  return (
    <View className="mx-[12px] mt-[10px] flex-row flex-wrap gap-[8px]">
      {draftCount > 0 ? (
        <Squish accessibilityRole="button" accessibilityLabel={t("下書き {n} 件を開く", { n: draftCount })} onPress={() => router.push("/drafts")} className="flex-1">
          <View className="flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]">
            <Icon name="draft" size={15} tone="accent" />
            <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
              {t("下書き {n} 件", { n: draftCount })}
            </Txt>
            <Icon name="chevron-right" size={14} tone="accent" />
          </View>
        </Squish>
      ) : null}
      {scheduledCount > 0 ? (
        <Squish accessibilityRole="button" accessibilityLabel={t("予約 {n} 件を開く", { n: scheduledCount })} onPress={() => router.push("/scheduled")} className="flex-1">
          <View className="flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]">
            <Icon name="clock" size={15} tone="accent" />
            <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
              {t("予約 {n} 件", { n: scheduledCount })}
            </Txt>
            <Icon name="chevron-right" size={14} tone="accent" />
          </View>
        </Squish>
      ) : null}
    </View>
  );
}

/** 投稿するアカウント。署名できるアカウントがいくつかあれば、押すと選ぶシートを開く */
export function AuthorRow({
  signingAccounts,
  authorPubkey,
  myProfile,
  other,
  mode,
  busy,
  chooseAuthor,
}: {
  signingAccounts: { pubkey: string; mode: SignerMode }[];
  authorPubkey: string | null | undefined;
  myProfile: NDKUserProfile | undefined;
  other: boolean;
  mode: SignerMode;
  busy: boolean;
  chooseAuthor: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={
        signingAccounts.length > 1 ? "button" : undefined
      }
      accessibilityLabel={
        signingAccounts.length > 1
          ? t("投稿するアカウントを選ぶ")
          : undefined
      }
      disabled={signingAccounts.length < 2 || busy}
      onPress={chooseAuthor}
      className="flex-row items-center gap-[10px] px-[16px] pt-[14px]"
    >
      {authorPubkey ? <Avatar pubkey={authorPubkey} size={40} /> : null}
      <View className="flex-1">
        <Txt className="text-[15px] font-bold" numberOfLines={1}>
          {authorPubkey ? displayName(myProfile, authorPubkey) : ""}
        </Txt>
        {/* ログインのしかた（「秘密鍵」など）は、アカウントを選べるときだけ出す。1 つだけのときに名前の下へ「秘密鍵」と出すと、
            秘密鍵を投稿するように読める */}
        {other || signingAccounts.length > 1 ? (
          <Txt tone={other ? "accent" : "sub"} className="text-[12px]">
            {other ? t("ほかのアカウントで投稿") : t(SIGNER_LABEL[mode])}
          </Txt>
        ) : null}
      </View>
      {signingAccounts.length > 1 ? (
        // ほかのアカウントでも投稿できることを、アイコンを重ねた「切り替え」で見せる
        <View className="flex-row items-center gap-[6px] rounded-full bg-chip py-[4px] pl-[4px] pr-[10px]">
          <View className="flex-row">
            {signingAccounts
              .filter((a) => a.pubkey !== authorPubkey)
              .slice(0, 2)
              .map((a, i) => (
                <View
                  key={a.pubkey}
                  style={{ marginLeft: i === 0 ? 0 : -8 }}
                >
                  <Avatar pubkey={a.pubkey} size={22} border="line" />
                </View>
              ))}
          </View>
          <Txt tone="sub" className="text-[12px] font-bold">
            {t("切り替え")}
          </Txt>
          <Icon name="chevron-down" size={13} tone="sub" />
        </View>
      ) : null}
    </Pressable>
  );
}
