import { nip19 } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { ComposeFab } from "@/components/ComposeFab";
import { SignerBanner } from "@/components/account/SignerBanner";
import { useAccountSwitcher } from "@/components/account/switcher";
import { Icon, type IconName } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { ProfileIconButton, ProfileView } from "@/components/ProfileView";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { shareText } from "@/lib/share";
import { useAccount, useAccounts, useCanSign } from "@/nostr/account";

/**
 * 下の「マイページ」タブ：自分のプロフィールと投稿。
 * 見出しの左の名前を押すとアカウントの切り替え（Instagram と同じ）、右に QR コードと設定
 */
export default function ProfileTab() {
  const me = useAccount((s) => s.pubkey);
  // 「自分の名刺も見せる」（名刺の交換の画面）から来たら、名刺を裏返して出す。読んだら消す（もう一度来たときにまた裏返せるように）
  const { card } = useLocalSearchParams<{ card?: string }>();
  useEffect(() => {
    if (card) router.setParams({ card: undefined });
  }, [card]);
  if (!me) return null;
  return <MyProfile pubkey={me} cardBack={card === "back"} />;
}

function MyProfile({ pubkey, cardBack }: { pubkey: string; cardBack: boolean }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const accounts = useAccounts();
  const openAccounts = useAccountSwitcher();
  const canSign = useCanSign();
  return (
    <View className="flex-1">
      <Window
        title="マイページ"
        lead={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={accounts.length > 1 ? `${name}（アカウントを切り替える・${accounts.length} アカウント）` : `${name}（アカウントを切り替え・追加）`}
            hitSlop={6}
            onPress={() => {
              feedback.tap();
              openAccounts();
            }}
            className="min-w-0 flex-shrink flex-row items-center gap-[4px] pl-[8px]"
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Txt round className="flex-shrink text-[19px]" numberOfLines={1}>
              {name}
            </Txt>
            <Icon name="chevron-down" size={18} tone="fg" weight={2.4} />
          </Pressable>
        }
        right={
          <View className="flex-row gap-[4px]">
            <HeadButton icon="qr" label="QR コード" onPress={() => router.push(`/qr/${pubkey}`)} />
            <HeadButton icon="gear" label="設定" onPress={() => router.push("/settings")} />
          </View>
        }
      >
        <SignerBanner />
        <ProfileView
          pubkey={pubkey}
          cardBack={cardBack}
          actions={
            <>
              <Button icon="edit" label="プロフィールを編集" style={{ flex: 1 }} onPress={canSign ? () => router.push("/profile-edit") : explainReadonly} />
              <ProfileIconButton icon="share" label="プロフィールを共有" onPress={() => void shareText(`https://njump.me/${nip19.npubEncode(pubkey)}`)} />
            </>
          }
        />
      </Window>
      <ComposeFab />
    </View>
  );
}

function HeadButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      onPress={onPress}
      className="h-[38px] w-[38px] items-center justify-center rounded-full"
      style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
    >
      <Icon name={icon} size={21} tone="fg" />
    </Pressable>
  );
}
