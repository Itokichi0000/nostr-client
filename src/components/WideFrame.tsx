// 広い画面（パソコンのブラウザ）の枠。左にメニューと炎の投稿ボタン、真ん中に画面（スマホと同じ幅の列）、
// さらに広ければ右に「いまの空」（狼煙・リレー・ブロック高）とキーボードの操作。スマホ・iPhone では何もしない
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { router, usePathname } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { useRelayCount } from "@/hooks/useRelayCount";
import { COLUMN_WIDTH, useWide } from "@/hooks/useWide";
import { useBlockTip } from "@/lib/blocks";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber } from "@/lib/format";
import { SIGNER_LABEL, useAccount, useAccounts, useCanSign, useSwitchAccount } from "@/nostr/account";
import { useNewAlertCount } from "@/nostr/alerts";
import { useUnreadTotal } from "@/nostr/dm/store";
import { useActiveRelays } from "@/nostr/userRelays";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar } from "./Avatar";
import { Icon, type IconName } from "./icons/Icon";
import { explainReadonly } from "./note/noteMenu";
import { Landscape, skyAt } from "./SkyHeader";
import { FlameButton } from "./TabBar";
import { Txt } from "./Txt";

type NavItem = { path: string; label: string; icon: IconName | "avatar"; badge?: number };

function NavRow({ item, active }: { item: NavItem; active: boolean }) {
  const me = useAccount((s) => s.pubkey);
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${item.label}${item.badge ? `、未読 ${item.badge}` : ""}`}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      onPress={() => {
        if (active) return;
        feedback.tap();
        router.navigate(item.path as never);
      }}
      className={`h-[48px] flex-row items-center gap-[14px] rounded-full px-[16px] ${active ? "bg-soft" : hover ? "bg-chip" : ""}`}
    >
      <View>
        {item.icon === "avatar" ? (
          me ? (
            <Avatar pubkey={me} size={26} border={active ? "accent" : "line"} />
          ) : (
            <Icon name="user" size={24} tone={active ? "accent" : "fg"} />
          )
        ) : (
          <Icon name={item.icon} size={24} tone={active ? "accent" : "fg"} weight={active ? 2.3 : 1.9} />
        )}
        {item.badge ? (
          <View className="absolute left-[15px] top-[-6px] h-[18px] min-w-[18px] items-center justify-center rounded-full bg-hot px-[4px]">
            <Txt tone="panel" className="text-[10.5px] font-bold">
              {item.badge > 99 ? "99+" : item.badge}
            </Txt>
          </View>
        ) : null}
      </View>
      <Txt round tone={active ? "accent" : "fg"} className="text-[17px]">
        {item.label}
      </Txt>
    </Pressable>
  );
}

function SideNav() {
  const path = usePathname();
  const canSign = useCanSign();
  const compose = canSign ? () => router.push("/compose") : explainReadonly;
  const alerts = useNewAlertCount();
  const dms = useUnreadTotal();
  const items: NavItem[] = [
    { path: "/", label: "ホーム", icon: "home" },
    { path: "/alerts", label: "通知", icon: "bell", badge: alerts },
    { path: "/dm", label: "メッセージ", icon: "mail", badge: dms },
    { path: "/search", label: "さがす", icon: "search" },
    { path: "/highlights", label: "ハイライト", icon: "trending" },
    { path: "/me", label: "マイページ", icon: "avatar" },
    { path: "/settings", label: "設定", icon: "gear" },
  ];
  // あまり毎日は使わないもの（「もっと見る」で開く）
  const more: NavItem[] = [
    { path: "/discover", label: "見つける", icon: "compass" },
    { path: "/communities", label: "コミュニティ", icon: "users" },
    { path: "/groups", label: "グループ", icon: "hash" },
    { path: "/collections", label: "コレクション", icon: "layers" },
    { path: "/constellation", label: "星座", icon: "users" },
    { path: "/travel", label: "旅のモード", icon: "map" },
    { path: "/passport", label: "パスポート", icon: "passport" },
    { path: "/events", label: "イベント", icon: "calendar" },
    { path: "/live", label: "ライブ", icon: "live" },
    { path: "/scheduled", label: "予約送信", icon: "clock" },
  ];
  const isActive = (item: NavItem) => (item.path === "/" ? path === "/" : path.startsWith(item.path));
  const [openMore, setOpenMore] = useState(false);
  const showMore = openMore || more.some(isActive);
  return (
    <ScrollView style={{ width: 250, flexShrink: 0 }} contentContainerStyle={{ gap: 4, paddingHorizontal: 14, paddingVertical: 18 }} showsVerticalScrollIndicator={false}>
      <Pressable accessibilityRole="link" accessibilityLabel="ホームへ" onPress={() => router.navigate("/")} className="flex-row items-center gap-[8px] px-[14px] pb-[14px]">
        <Icon name="flame" size={26} tone="accent" />
        <Txt round className="text-[24px]">
          Noroshi
        </Txt>
      </Pressable>
      {items.map((item) => (
        <NavRow key={item.path} item={item} active={isActive(item)} />
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showMore }}
        accessibilityLabel={showMore ? "たたむ" : "もっと見る"}
        onPress={() => setOpenMore((v) => !v)}
        className="flex-row items-center gap-[10px] rounded-full px-[14px] py-[8px]"
      >
        <Icon name={showMore ? "chevron-down" : "more"} size={20} tone="sub" />
        <Txt tone="sub" className="text-[14px] font-bold">
          {showMore ? "たたむ" : "もっと見る"}
        </Txt>
      </Pressable>
      {showMore ? more.map((item) => <NavRow key={item.path} item={item} active={isActive(item)} />) : null}
      <View className="mt-[14px] flex-row items-center gap-[12px] pl-[2px]">
        <FlameButton size={48} onPress={compose} />
        <Pressable accessibilityElementsHidden importantForAccessibility="no" onPress={compose}>
          <Txt round tone="accent" className="text-[16px]">
            のろしを上げる
          </Txt>
        </Pressable>
      </View>
      <AccountSwitcher />
    </ScrollView>
  );
}

/** ログインしているアカウント。押すとすぐに切り替わる（いまのアカウントは枠で示す） */
function AccountSwitcher() {
  const me = useAccount((s) => s.pubkey);
  const accounts = useAccounts();
  const switchAccount = useSwitchAccount();
  const profiles = useUserProfilesStore((s) => s.profiles);
  return (
    <View className="mt-[18px] gap-[8px] px-[14px]">
      <Txt tone="sub" className="text-[12px] font-bold">
        アカウント
      </Txt>
      <View className="flex-row flex-wrap items-center gap-[8px]">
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
              style={{ opacity: current ? 1 : 0.75 }}
            >
              <Avatar pubkey={a.pubkey} size={34} border={current ? "accent" : "line"} />
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="アカウントを追加"
          onPress={() => router.push("/account-add")}
          className="h-[34px] w-[34px] items-center justify-center rounded-full border border-dashed border-line"
        >
          <Icon name="plus" size={16} tone="sub" />
        </Pressable>
      </View>
    </View>
  );
}

/** 右の列：いまの空（つながっているリレーの数だけ狼煙が灯る）と、キーボードの操作 */
function RightRail() {
  const { colors } = useTheme();
  const now = useNow();
  const sky = useMemo(() => skyAt(new Date(now * 1000)), [now]);
  const lit = useRelayCount();
  const active = useActiveRelays((s) => s.urls.length);
  const total = Math.max(active, lit, 1);
  const block = useBlockTip((s) => s.height);
  const keys: [string, string][] = [
    ["N", "新しい投稿"],
    ["J / K", "次・前の投稿"],
    ["Ctrl + Enter", "投稿する（Mac は ⌘ + Enter）"],
    ["Esc", "閉じる・戻る"],
  ];
  return (
    <ScrollView style={{ width: 320, flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 14, padding: 18 }}>
      <View className="overflow-hidden rounded-[20px] border border-line bg-panel">
        <View style={{ height: 120 }}>
          <Landscape sky={sky} height={120} width={284} panel={colors.panel} lit={Math.min(lit, total)} total={total} />
        </View>
        <View className="gap-[4px] px-[14px] pb-[14px]">
          <Txt round className="text-[15px]">
            {sky.name}の空
          </Txt>
          <Txt tone="sub" className="text-[12px] leading-[19px]">
            {total} 個のリレーのうち {lit} 個に狼煙が灯っています。
            {block ? `ビットコインのブロック高は #${formatNumber(block)}。` : ""}
          </Txt>
          <Pressable accessibilityRole="link" onPress={() => router.push("/settings")} className="pt-[4px]">
            <Txt tone="accent" className="text-[12px] font-bold">
              リレーの設定 ›
            </Txt>
          </Pressable>
        </View>
      </View>
      <View className="gap-[8px] rounded-[20px] border border-line bg-panel p-[14px]">
        <Txt round className="text-[15px]">
          キーボードで
        </Txt>
        {keys.map(([k, v]) => (
          <View key={k} className="flex-row items-center gap-[10px]">
            <View className="min-w-[96px] items-center rounded-[8px] bg-chip px-[8px] py-[3px]">
              <Txt className="text-[11px] font-bold">{k}</Txt>
            </View>
            <Txt tone="sub" className="flex-1 text-[12px]">
              {v}
            </Txt>
          </View>
        ))}
      </View>
      <Txt tone="sub" className="px-[4px] text-[11px] leading-[17px]">
        Noroshi — 丘から丘へ合図を運ぶ狼煙のように、リレーが投稿を運ぶ Nostr クライアント
      </Txt>
    </ScrollView>
  );
}

/** 広い画面なら左のメニュー・真ん中の列・右の空で包む（nav が false のとき＝ログイン前は真ん中の列だけ）。狭ければそのまま */
export function WideFrame({ children, nav }: { children: ReactNode; nav: boolean }) {
  const { wide, xwide } = useWide();
  if (!wide) return <>{children}</>;
  return (
    <View className="flex-1 flex-row justify-center bg-page">
      {nav ? <SideNav /> : null}
      <View className="border-x border-line bg-panel" style={{ width: COLUMN_WIDTH, flexShrink: 1 }}>
        {children}
      </View>
      {nav && xwide ? <RightRail /> : null}
    </View>
  );
}
