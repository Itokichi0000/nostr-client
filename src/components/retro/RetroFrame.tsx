// Mac 版のレトロ表示の画面の枠：デスクトップの色の上に、左のメニューの窓・真ん中の列・右の「いまの空」の窓、
// いちばん下にタスクバー（スタート・ストーリーの人・リレーの数・ブロック高・時計）
import { router, usePathname } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { gradient } from "@/lib/gradient";
import { useRelayCount } from "@/hooks/useRelayCount";
import { useWide } from "@/hooks/useWide";
import { useBlockTip } from "@/lib/blocks";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useAccount, useCanSign } from "@/nostr/account";
import { useNewAlertCount } from "@/nostr/alerts";
import { useUnreadTotal } from "@/nostr/dm/store";
import { openStory, storyPeople, useStories } from "@/nostr/stories";
import { useActiveRelays } from "@/nostr/userRelays";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { Avatar } from "../Avatar";
import { Icon, type IconName } from "../icons/Icon";
import { explainReadonly } from "../note/noteMenu";
import { Landscape, skyAt } from "../SkyHeader";
import { DARK, FACE, FACE_LIGHT, RAISED, STATUS, SUNKEN } from "./bevel";
import { DotText, RetroButton, RetroWindow } from "./Retro";

/** レトロ表示の真ん中の列の幅（写真を大きく見せるので、ふだんより広い） */
export const RETRO_COLUMN = 720;
const TASKBAR = 36;

type NavItem = { path: string; label: string; icon: IconName; badge?: number };

export function useRetroNav(): NavItem[] {
  const alerts = useNewAlertCount();
  const dms = useUnreadTotal();
  return [
    { path: "/", label: "ホーム", icon: "home" },
    { path: "/photos", label: "写真", icon: "image" },
    { path: "/plaza", label: "ほかのアプリの広場", icon: "globe" },
    { path: "/alerts", label: "通知", icon: "bell", badge: alerts },
    { path: "/dm", label: "メッセージ", icon: "mail", badge: dms },
    { path: "/search", label: "さがす", icon: "search" },
    { path: "/highlights", label: "ハイライト", icon: "trending" },
    { path: "/me", label: "マイページ", icon: "user" },
    { path: "/settings", label: "設定", icon: "gear" },
  ];
}

const isActive = (item: NavItem, path: string) => (item.path === "/" ? path === "/" : path.startsWith(item.path));

function MenuRow({ item, active, onPress }: { item: NavItem; active: boolean; onPress: () => void }) {
  const [hover, setHover] = useState(false);
  const lit = hover || active;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${item.label}${item.badge ? `、未読 ${item.badge}` : ""}`}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      onPress={onPress}
      style={{ height: 34, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, backgroundColor: lit ? "#000080" : "transparent" }}
    >
      <Icon name={item.icon} size={20} color={lit ? "#ffffff" : "#000000"} weight={2} />
      <DotText style={{ flex: 1, fontSize: 15, color: lit ? "#ffffff" : "#000000" }} numberOfLines={1}>
        {item.label}
      </DotText>
      {item.badge ? (
        <View style={{ minWidth: 22, paddingHorizontal: 4, alignItems: "center", backgroundColor: "#ff5268", borderWidth: 1, borderColor: DARK }}>
          <DotText style={{ fontSize: 12, color: "#ffffff" }}>{item.badge > 99 ? "99+" : item.badge}</DotText>
        </View>
      ) : null}
    </Pressable>
  );
}

const go = (path: string) => {
  feedback.tap();
  router.navigate(path as never);
};

function SideMenu({ accounts }: { accounts: ReactNode }) {
  const path = usePathname();
  const items = useRetroNav();
  const canSign = useCanSign();
  return (
    <ScrollView style={{ width: 240, flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 14, paddingBottom: 14 }}>
      <RetroWindow title="Noroshi" icon={<Icon name="flame" size={16} color="#ffd9b8" />} status={["Mac 版"]}>
        <View style={{ paddingVertical: 4 }}>
          {items.map((item) => (
            <MenuRow key={item.path} item={item} active={isActive(item, path)} onPress={() => !isActive(item, path) && go(item.path)} />
          ))}
        </View>
        <View style={{ padding: 6 }}>
          <RetroButton a11y="のろしを上げる（新しい投稿）" onPress={canSign ? () => router.push("/compose") : explainReadonly} style={{ height: 40 }}>
            <Icon name="flame" size={20} color="#e8601c" />
            <DotText style={{ fontSize: 15 }}>のろしを上げる</DotText>
          </RetroButton>
        </View>
      </RetroWindow>
      <RetroWindow title="アカウント">
        <View style={{ margin: 3, backgroundColor: "#ffffff", boxShadow: SUNKEN, paddingBottom: 12 }}>{accounts}</View>
      </RetroWindow>
    </ScrollView>
  );
}

function Rail() {
  const now = useNow();
  const sky = useMemo(() => skyAt(new Date(now * 1000)), [now]);
  const lit = useRelayCount();
  const active = useActiveRelays((s) => s.urls.length);
  const total = Math.max(active, lit, 1);
  const block = useBlockTip((s) => s.height);
  const keys: [string, string][] = [
    ["N", "新しい投稿"],
    ["J / K", "次・前の投稿"],
    ["← →", "ストーリーをめくる"],
    ["Space", "ストーリーを止める"],
    ["⌘ + Enter", "投稿する"],
    ["Esc", "閉じる・戻る"],
  ];
  return (
    <ScrollView style={{ width: 300, flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 14, paddingBottom: 14 }}>
      <RetroWindow title="いまの空.exe" icon={<Icon name="flame" size={16} color="#ffd9b8" />} status={[`${sky.name}の空`, `${lit}/${total}`]}>
        <View style={{ margin: 3, height: 126, boxShadow: SUNKEN, padding: 2, backgroundColor: "#ffffff" }}>
          <Landscape sky={sky} height={122} width={284} panel="#ffffff" lit={Math.min(lit, total)} total={total} />
        </View>
        <DotText style={{ padding: 6, fontSize: 12, lineHeight: 18 }}>
          {total} 個のリレーのうち {lit} 個に狼煙が灯っています。{block ? `ブロック高 #${formatNumber(block)}。` : ""}
        </DotText>
      </RetroWindow>
      <RetroWindow title="キーボード.txt">
        <View style={{ margin: 3, backgroundColor: "#ffffff", boxShadow: SUNKEN, padding: 8, gap: 6 }}>
          {keys.map(([k, v]) => (
            <View key={k} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ minWidth: 86, alignItems: "center", paddingVertical: 2, backgroundColor: FACE, boxShadow: RAISED }}>
                <DotText style={{ fontSize: 12 }}>{k}</DotText>
              </View>
              <DotText style={{ flex: 1, fontSize: 12 }}>{v}</DotText>
            </View>
          ))}
        </View>
      </RetroWindow>
    </ScrollView>
  );
}

function StartMenu({ onClose }: { onClose: () => void }) {
  const items = useRetroNav();
  const setRetro = usePrefs((s) => s.setRetro);
  const canSign = useCanSign();
  const pick = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <>
      <Pressable accessibilityLabel="スタートメニューを閉じる" onPress={onClose} style={{ position: "absolute", left: 0, right: 0, top: -4000, bottom: 0 }} />
      <View accessibilityRole="menu" style={{ position: "absolute", left: 2, bottom: TASKBAR - 2, width: 260, flexDirection: "row", backgroundColor: FACE, padding: 3, boxShadow: RAISED }}>
        <View style={{ width: 26, ...gradient("linear-gradient(0deg, #8a3409, #e8601c)"), justifyContent: "flex-end", alignItems: "center", paddingBottom: 8 }}>
          <DotText style={{ color: "#ffffff", fontSize: 16, width: 120, transform: [{ rotate: "-90deg" }], marginBottom: 50 }}>Noroshi 98</DotText>
        </View>
        <View style={{ flex: 1 }}>
          <MenuRow item={{ path: "/compose", label: "のろしを上げる", icon: "flame" }} active={false} onPress={pick(canSign ? () => router.push("/compose") : explainReadonly)} />
          <View style={{ height: 2, marginVertical: 2, marginHorizontal: 4, boxShadow: `inset 0 1px #808080, inset 0 -1px #ffffff` }} />
          {items.map((item) => (
            <MenuRow key={item.path} item={item} active={false} onPress={pick(() => go(item.path))} />
          ))}
          <View style={{ height: 2, marginVertical: 2, marginHorizontal: 4, boxShadow: `inset 0 1px #808080, inset 0 -1px #ffffff` }} />
          <MenuRow item={{ path: "", label: "ふつうの表示に戻す", icon: "switch" }} active={false} onPress={pick(() => setRetro(false))} />
        </View>
      </View>
    </>
  );
}

function Clock() {
  const now = useNow();
  const d = new Date(now * 1000);
  return <>{`${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`}</>;
}

function Taskbar() {
  const [start, setStart] = useState(false);
  const me = useAccount((s) => s.pubkey);
  const byPerson = useStories((s) => s.byPerson);
  const seen = usePrefs((s) => s.seenStories);
  const people = useMemo(() => storyPeople(byPerson, me, seen).filter((p) => p.unseen && p.pubkey !== me).slice(0, 5), [byPerson, me, seen]);
  const profiles = useUserProfilesStore((s) => s.profiles);
  const lit = useRelayCount();
  const active = useActiveRelays((s) => s.urls.length);
  const block = useBlockTip((s) => s.height);
  return (
    <View style={{ height: TASKBAR, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 2, backgroundColor: FACE, boxShadow: `inset 0 1px ${FACE_LIGHT}, inset 0 2px #ffffff`, zIndex: 700 }}>
      {start ? <StartMenu onClose={() => setStart(false)} /> : null}
      <RetroButton a11y="スタートメニュー" down={start} onPress={() => setStart((s) => !s)} style={{ height: 28 }}>
        <Icon name="flame" size={18} color="#e8601c" />
        <DotText style={{ fontSize: 14, fontWeight: "700" }}>スタート</DotText>
      </RetroButton>
      <View style={{ width: 2, height: 26, boxShadow: `inset 1px 0 #808080, inset -1px 0 #ffffff` }} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 4, alignItems: "center" }}>
        {people.map((p) => (
          <RetroButton key={p.pubkey} a11y={`${displayName(profiles.get(p.pubkey), p.pubkey)}の新しいストーリー`} onPress={() => openStory(p.pubkey)} style={{ height: 28, maxWidth: 170, justifyContent: "flex-start" }}>
            <Avatar pubkey={p.pubkey} size={18} />
            <DotText numberOfLines={1} style={{ flexShrink: 1, fontSize: 12 }}>
              {displayName(profiles.get(p.pubkey), p.pubkey)}
            </DotText>
          </RetroButton>
        ))}
      </ScrollView>
      <View accessibilityRole="text" style={{ height: 28, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, boxShadow: STATUS }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <View style={{ width: 9, height: 9, backgroundColor: lit > 0 ? "#3fdc5a" : "#c0392b", boxShadow: `inset -1px -1px rgba(0,0,0,0.4)` }} />
          <DotText style={{ fontSize: 12 }}>
            {lit}/{Math.max(active, lit, 1)}
          </DotText>
        </View>
        {block ? <DotText style={{ fontSize: 12 }}>#{formatNumber(block)}</DotText> : null}
        <DotText style={{ fontSize: 12 }}>
          <Clock />
        </DotText>
      </View>
    </View>
  );
}

/** レトロ表示の枠。狭い窓では真ん中の列だけ（タスクバーも出さない） */
export function RetroFrame({ children, nav, accounts }: { children: ReactNode; nav: boolean; accounts: ReactNode }) {
  const { wide, xwide } = useWide();
  const desk = usePrefs((s) => s.retroDesk);
  if (!wide) return <View style={{ flex: 1, backgroundColor: desk }}>{children}</View>;
  return (
    <View style={{ flex: 1, backgroundColor: desk }}>
      <View style={{ flex: 1, flexDirection: "row", justifyContent: "center", gap: 16, paddingTop: 14, paddingHorizontal: 14 }}>
        {nav ? <SideMenu accounts={accounts} /> : null}
        <View style={{ width: RETRO_COLUMN, flexShrink: 1 }}>{children}</View>
        {nav && xwide ? <Rail /> : null}
      </View>
      {nav ? <Taskbar /> : null}
    </View>
  );
}
