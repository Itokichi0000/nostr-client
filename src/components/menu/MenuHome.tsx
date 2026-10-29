// スマホのメニュー（下の「メニュー」タブ）。上に自分のプロフィールのカードとアカウント、
// その下に機能を分けてマス目に並べる（プロフィールの下にボタンを詰め込まない）
import { useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { SignerBanner } from "@/components/account/SignerBanner";
import { useAccountSwitcher } from "@/components/account/switcher";
import { Icon, type IconName } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName, shortNpub } from "@/lib/format";
import { SIGNER_LABEL, useAccount, useAccounts, useCanSign, useSignerMode, useSwitchAccount } from "@/nostr/account";
import { useNewFootprints } from "@/nostr/footprints";
import { MENU_SECTIONS, type MenuItem } from "./menuItems";

function ProfileCard({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  const mode = useSignerMode();
  const name = displayName(profile, pubkey);
  const nip05 = typeof profile?.nip05 === "string" ? profile.nip05.replace(/^_@/, "") : "";
  return (
    <View className="mx-[14px] overflow-hidden rounded-[22px] border border-line bg-panel">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${name} のプロフィールと投稿を見る`}
        onPress={() => router.push(`/user/${pubkey}`)}
        className="flex-row items-center gap-[12px] px-[14px] py-[14px]"
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      >
        <Avatar pubkey={pubkey} size={56} border="accent" />
        <View className="flex-1 gap-[2px]">
          <Txt round className="text-[18px]" numberOfLines={1}>
            {name}
          </Txt>
          <Txt tone="sub" className="text-[12.5px]" numberOfLines={1}>
            {nip05 || shortNpub(pubkey)}
          </Txt>
          <Txt tone="accent" className="text-[12px] font-bold">
            プロフィールと投稿を見る ›
          </Txt>
        </View>
      </Pressable>
      <View className="flex-row border-t border-line">
        <CardAction icon="edit" label="編集" onPress={mode === "readonly" ? explainReadonly : () => router.push("/profile-edit")} />
        <View className="w-[1px] bg-line" />
        <CardAction icon="qr" label="QR コード" onPress={() => router.push(`/qr/${pubkey}`)} />
        <View className="w-[1px] bg-line" />
        <CardAction icon="gear" label="設定" onPress={() => router.push("/settings")} />
      </View>
    </View>
  );
}

function CardAction({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="h-[44px] flex-1 flex-row items-center justify-center gap-[6px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
    >
      <Icon name={icon} size={17} tone="accent" />
      <Txt className="text-[13px] font-bold">{label}</Txt>
    </Pressable>
  );
}

/** ログインしているアカウント。押すと切り替わる。長押し・「管理」で一覧（ログアウトなど）を開く */
function Accounts() {
  const me = useAccount((s) => s.pubkey);
  const accounts = useAccounts();
  const switchAccount = useSwitchAccount();
  const openAccounts = useAccountSwitcher();
  const profiles = useUserProfilesStore((s) => s.profiles);
  return (
    <View className="mx-[14px] gap-[8px]">
      <View className="flex-row items-center justify-between px-[4px]">
        <Txt tone="sub" className="text-[12.5px] font-bold">
          アカウント
        </Txt>
        <Pressable accessibilityRole="button" accessibilityLabel="アカウントを管理" onPress={openAccounts} hitSlop={8}>
          <Txt tone="accent" className="text-[12.5px] font-bold">
            管理 ›
          </Txt>
        </Pressable>
      </View>
      <ScrollView scrollsToTop={false} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 2 }}>
        {accounts.map((a) => {
          const current = a.pubkey === me;
          const name = displayName(profiles.get(a.pubkey), a.pubkey);
          return (
            <Pressable
              key={a.pubkey}
              accessibilityRole="button"
              accessibilityState={{ selected: current }}
              accessibilityLabel={`${name}（${SIGNER_LABEL[a.mode]}）${current ? "・使用中" : "に切り替える"}`}
              onPress={() => {
                if (current) return;
                feedback.tap();
                switchAccount(a.pubkey);
              }}
              className={`w-[72px] items-center gap-[4px] rounded-[16px] py-[8px] ${current ? "bg-soft" : "bg-chip"}`}
            >
              <Avatar pubkey={a.pubkey} size={36} border={current ? "accent" : "line"} />
              <Txt tone={current ? "accent" : "fg"} className="text-[11px] font-bold" numberOfLines={1}>
                {name}
              </Txt>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="アカウントを追加"
          onPress={() => router.push("/account-add")}
          className="w-[72px] items-center justify-center gap-[4px] rounded-[16px] border border-dashed border-line py-[8px]"
        >
          <View className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip">
            <Icon name="plus" size={17} tone="sub" />
          </View>
          <Txt tone="sub" className="text-[11px] font-bold">
            追加
          </Txt>
        </Pressable>
      </ScrollView>
    </View>
  );
}

function Tile({ item, canSign, badge = 0 }: { item: MenuItem; canSign: boolean; badge?: number }) {
  const locked = item.sign && !canSign;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={badge > 0 ? `${item.label}（新しく ${badge} 人）` : item.label}
      accessibilityHint={locked ? "署名方式でログインすると使えます" : undefined}
      onPress={() => {
        if (locked) return explainReadonly();
        feedback.tap();
        router.push(item.path as never);
      }}
      className="w-1/4 items-center gap-[6px] py-[8px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1, transform: [{ scale: pressed ? 0.95 : 1 }] })}
    >
      <View className="h-[48px] w-[48px] items-center justify-center rounded-[16px] bg-soft">
        <Icon name={item.icon} size={22} tone="accent" />
        {locked ? (
          <View className="absolute bottom-[-3px] right-[-3px] h-[18px] w-[18px] items-center justify-center rounded-full border-2 border-panel bg-chip">
            <Icon name="lock" size={10} tone="sub" />
          </View>
        ) : badge > 0 ? (
          <View className="absolute right-[-6px] top-[-5px] h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-panel bg-hot px-[4px]">
            <Txt tone="panel" className="text-[10px] font-bold" maxFontSizeMultiplier={1}>
              {badge > 99 ? "99+" : badge}
            </Txt>
          </View>
        ) : null}
      </View>
      <Txt className="text-center text-[11px] leading-[15px]" numberOfLines={2}>
        {item.label}
      </Txt>
    </Pressable>
  );
}

export function MenuHome({ pubkey }: { pubkey: string }) {
  const canSign = useCanSign();
  const footprints = useNewFootprints(pubkey);
  return (
    <ScrollView className="flex-1 bg-page" contentContainerStyle={{ paddingTop: 12, paddingBottom: 28, gap: 16 }}>
      <SignerBanner />
      <ProfileCard pubkey={pubkey} />
      <Accounts />
      {MENU_SECTIONS.map((section) => (
        <View key={section.title} className="mx-[14px] gap-[4px]">
          <Txt tone="sub" className="px-[4px] text-[12.5px] font-bold" accessibilityRole="header">
            {section.title}
          </Txt>
          <View className="flex-row flex-wrap rounded-[22px] border border-line bg-panel px-[4px] py-[6px]">
            {section.items.map((item) => (
              <Tile key={item.path} item={item} canSign={canSign} badge={item.badge === "footprints" ? footprints : 0} />
            ))}
          </View>
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="ホームに並べるフィードを変える"
        onPress={() => router.push("/home-feeds")}
        className="mx-[14px] flex-row items-center gap-[10px] rounded-[18px] border border-line bg-panel px-[14px] py-[12px]"
      >
        <Icon name="sliders" size={18} tone="accent" />
        <Txt className="flex-1 text-[14px] font-bold">ホームの並びを変える</Txt>
        <Icon name="chevron-right" size={16} tone="sub" />
      </Pressable>
      <Txt tone="sub" className="px-[20px] text-center text-[11px] leading-[17px]">
        Noroshi — 丘から丘へ合図を運ぶ狼煙のように、リレーが投稿を運ぶ Nostr クライアント
      </Txt>
    </ScrollView>
  );
}
