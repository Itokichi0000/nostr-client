import { useCallback, useState } from "react";
import { nip19 } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { ComposeFab, useHideOnScroll } from "@/components/ComposeFab";
import { SignerBanner } from "@/components/account/SignerBanner";
import { BackupBanner } from "@/components/beginner/BeginnerCards";
import { useAccountSwitcher } from "@/components/account/switcher";
import { Icon, type IconName } from "@/components/icons/Icon";
import { MOTION, Squish } from "@/components/motion";
import { explainReadonly } from "@/components/note/noteMenu";
import { ProfileIconButton, ProfileView } from "@/components/ProfileView";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { shareText } from "@/lib/share";
import { useAccount, useAccounts, useCanSign } from "@/nostr/account";
import { t } from "@/i18n";
import { useSimpleMode } from "@/lib/simpleMode";

/**
 * 下の「マイページ」タブ：自分のプロフィールと投稿。
 * 見出しの左の名前を押すとアカウントの切り替え（Instagram と同じ）、右に QR コードと設定
 */
export default function ProfileTab() {
  const me = useAccount((s) => s.pubkey);
  if (!me) return null;
  return <MyProfile pubkey={me} />;
}

function MyProfile({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  const simple = useSimpleMode();
  const name = displayName(profile, pubkey);
  const accounts = useAccounts();
  const openAccounts = useAccountSwitcher();
  const canSign = useCanSign();
  // 浮かせた投稿のボタンは、名刺を読み過ぎてから出す（はじめから出すと、名刺の右下の共有・足あとのボタンに重なって押せなかった。iPhone 17 Pro で確かめた）。
  // 出たあとはホームと同じく、下へ読むと沈み、上へ戻すと出る
  const [fabHidden, fabScrolled] = useHideOnScroll();
  const [pastCard, setPastCard] = useState(false);
  const onScrolled = useCallback(
    (y: number) => {
      fabScrolled(y);
      setPastCard(y > CARD_PAST);
    },
    [fabScrolled],
  );
  return (
    <View className="flex-1">
      <Window
        title={t("マイページ")}
        lead={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={accounts.length > 1 ? t("{name}（アカウントを切り替える・{n} アカウント）", { name, n: accounts.length }) : t("{name}（アカウントを切り替え・追加）", { name })}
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
            <HeadButton icon="qr" label={t("QR コード")} onPress={() => router.push(`/qr/${pubkey}`)} />
            <HeadButton icon="gear" label={t("設定")} withText={simple} onPress={() => router.push("/settings")} />
          </View>
        }
      >
        {/* 読み取り専用の知らせは一覧の上に置き、プロフィールと一緒にすべらせる（外に置くと、文字を大きくしたとき画面の大半を占めたままになった） */}
        <ProfileView
          pubkey={pubkey}
          heading={
            <>
              <SignerBanner />
              <BackupBanner />
            </>
          }
          onScrolled={onScrolled}
          actions={
            <>
              <Button icon="edit" label={t("プロフィールを編集")} style={{ flex: 1 }} onPress={canSign ? () => router.push("/profile-edit") : explainReadonly} />
              <ProfileIconButton icon="share" label={t("プロフィールを共有")} onPress={() => void shareText(`https://njump.me/${nip19.npubEncode(pubkey)}`)} />
            </>
          }
        />
      </Window>
      <ComposeFab hidden={fabHidden} away={!pastCard} />
    </View>
  );
}

/** 見出しの右のアイコンのボタン。押すと沈み、離すとばねで戻る */
function HeadButton({ icon, label, onPress, withText }: { icon: IconName; label: string; onPress: () => void; withText?: boolean }) {
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      onPress={onPress}
      to={MOTION.pressIcon}
      faceStyle={({ pressed }) => ({
        height: 38,
        minWidth: 38,
        paddingHorizontal: withText ? 10 : 0,
        flexDirection: "row",
        gap: 4,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 19,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={21} tone="fg" />
      {/* かんたん表示のときは、歯車が何かわかるよう名前も出す */}
      {withText ? (
        <Txt className="text-[13px]" numberOfLines={1} maxFontSizeMultiplier={1.2}>
          {label}
        </Txt>
      ) : null}
    </Squish>
  );
}

/** 名刺を読み過ぎたとみなす位置（上からの px） */
const CARD_PAST = 420;
