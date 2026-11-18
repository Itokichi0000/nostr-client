// 広い画面（パソコンのブラウザ）の枠。左にメニューと炎の投稿ボタン、真ん中に画面（スマホと同じ幅の列）、
// さらに広ければ右の列（RightRail：いまの話題・よく見るタグ・おすすめの人）。スマホ・iPhone では何もしない
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { router, usePathname } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View, type ViewStyle } from "react-native";

import { openHelp } from "@/lib/help";
import { useWide } from "@/hooks/useWide";
import { LAYOUT_LIMITS, usePrefs, type Layout } from "@/lib/prefs";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { SIGNER_LABEL, useAccount, useAccounts, useCanSign, useSwitchAccount } from "@/nostr/account";
import { useNewAlertCount } from "@/nostr/alerts";
import { useUnreadTotal } from "@/nostr/dm/store";
import { useMarmotUnread } from "@/nostr/marmot/state";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { Avatar } from "./Avatar";
import { MOTION, Squish } from "./motion";
import { useNewFootprints } from "@/nostr/footprints";
import { MENU_SECTIONS } from "./menu/menuItems";
import { usePlayCheck } from "@/lib/play/flags";
import { Icon, type IconName } from "./icons/Icon";
import { explainReadonly } from "./note/noteMenu";
import { RightRail } from "./RightRail";
import { Txt } from "./Txt";
import { requestScrollTop } from "@/lib/scrollTopSignal";
import { t } from "@/i18n";

type NavItem = { path: string; label: string; icon: IconName | "avatar"; badge?: number };

function NavRow({ item, active }: { item: NavItem; active: boolean }) {
  const me = useAccount((s) => s.pubkey);
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityState={{ selected: active }}
      accessibilityLabel={item.badge ? t("{name}、未読 {n}", { name: t(item.label), n: item.badge }) : t(item.label)}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      onPress={() => {
        // いま開いている画面をもう一度押したら、一覧を先頭へ戻す（スマホの下のメニューと同じ）
        if (active) return requestScrollTop();
        feedback.tap();
        router.navigate(item.path as never);
      }}
      className={`h-[48px] flex-row items-center gap-[14px] rounded-full px-[16px] ${active ? "bg-soft" : hover ? "bg-chip" : ""}`}
      // マウスを乗せた・選んだときの地は、ふわっと替わる（パソコンだけの画面なので CSS の transition）
      style={NAV_FADE}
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
      <Txt round tone={active ? "accent" : "fg"} className="text-[17px]" numberOfLines={1} style={{ flexShrink: 1 }}>
        {t(item.label)}
      </Txt>
    </Pressable>
  );
}

const NAV_FADE = { transitionProperty: "background-color", transitionDuration: "160ms", transitionTimingFunction: "ease-out" } as unknown as ViewStyle;

function SideNav({ width }: { width: number }) {
  const path = usePathname();
  const canSign = useCanSign();
  const compose = canSign ? () => router.push("/compose") : explainReadonly;
  const alerts = useNewAlertCount();
  const dms = useUnreadTotal() + useMarmotUnread();
  const footprints = useNewFootprints(useAccount((s) => s.pubkey));
  // 名前は出すところで t() を通す（NavRow）
  const items: NavItem[] = [
    { path: "/", label: "ホーム", icon: "home" }, // i18n-ignore
    { path: "/alerts", label: "通知", icon: "bell", badge: alerts }, // i18n-ignore
    { path: "/dm", label: "メッセージ", icon: "mail", badge: dms }, // i18n-ignore
    { path: "/search", label: "さがす", icon: "search" }, // i18n-ignore
    { path: "/highlights", label: "ハイライト", icon: "trending" }, // i18n-ignore
    { path: "/web", label: "Web", icon: "globe" },
    { path: "/saved", label: "ブックマーク", icon: "bookmark" }, // i18n-ignore
    { path: "/profile", label: "マイページ", icon: "avatar" }, // i18n-ignore
    { path: "/settings", label: "設定", icon: "gear" }, // i18n-ignore
  ];
  const playOn = usePlayCheck();
  // あまり毎日は使わないもの（「もっと見る」で開く）。スマホのメニューと同じ一覧から、上に出したものを除いて並べる
  const more: NavItem[] = MENU_SECTIONS.flatMap((sec) => sec.items)
    .filter((m) => !m.phoneOnly && !items.some((i) => i.path === m.path) && (!m.play || playOn(m.play)))
    .map((m) => ({ path: m.path, label: m.label, icon: m.icon, badge: m.badge === "footprints" ? footprints : undefined }));
  const isActive = (item: NavItem) => (item.path === "/" ? path === "/" : path.startsWith(item.path));
  const [openMore, setOpenMore] = useState(false);
  const showMore = openMore || more.some(isActive);
  return (
    <ScrollView style={{ width, flexShrink: 0 }} contentContainerStyle={{ gap: 4, paddingHorizontal: 14, paddingVertical: 18 }} showsVerticalScrollIndicator={false}>
      <Pressable accessibilityRole="link" accessibilityLabel={t("Noroshi の使い方を開く")} onPress={openHelp} className="flex-row items-center gap-[8px] px-[14px] pb-[14px]">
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
        accessibilityLabel={showMore ? t("たたむ") : t("もっと見る")}
        onPress={() => setOpenMore((v) => !v)}
        className="flex-row items-center gap-[10px] rounded-full px-[14px] py-[8px]"
      >
        <Icon name={showMore ? "chevron-down" : "more"} size={20} tone="sub" />
        <Txt tone="sub" className="text-[14px] font-bold">
          {showMore ? t("たたむ") : t("もっと見る")}
        </Txt>
      </Pressable>
      {showMore ? more.map((item) => <NavRow key={item.path} item={item} active={isActive(item)} />) : null}
      <PostButton onPress={compose} />
      <AccountSwitcher />
    </ScrollView>
  );
}

/** Misskey の左のメニューの「ノート」と同じ、幅いっぱいのグラデーションの投稿ボタン。押すと沈み、離すとばねで戻る */
function PostButton({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={t("投稿する（のろしを上げる）")}
      onPress={onPress}
      to={MOTION.press}
      style={{ marginTop: 14 }}
      // 地は沈む中身に付ける（className を使わず style だけで書く。10-14 章）
      faceStyle={{
        height: 50,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        borderRadius: 999,
        backgroundColor: colors.accent,
        experimental_backgroundImage: `linear-gradient(90deg, ${colors.accent}, ${colors.deep})`,
        boxShadow: `0 6px 16px ${withAlpha(colors.accent, 0.35)}`,
      }}
    >
      <Icon name="flame" size={20} tone="panel" />
      <Txt round tone="panel" className="text-[16px]">
        {t("のろしを上げる")}
      </Txt>
    </Squish>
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
        {t("アカウント")}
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
              accessibilityLabel={current ? t("{name}（{mode}）・使用中", { name, mode: t(SIGNER_LABEL[a.mode]) }) : t("{name}（{mode}）に切り替える", { name, mode: t(SIGNER_LABEL[a.mode]) })}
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
          accessibilityLabel={t("アカウントを追加")}
          onPress={() => router.push("/account-add")}
          className="h-[34px] w-[34px] items-center justify-center rounded-full border border-dashed border-line"
        >
          <Icon name="plus" size={16} tone="sub" />
        </Pressable>
      </View>
    </View>
  );
}

/**
 * 列の右の端のつまみ。左右に引くと、その列の幅が変わる（離したときに覚える）。
 * キーボード・読み上げでは、ふやす・へらすで 20 ずつ
 */
function ResizeHandle({ part, value, onDrag, onDone, label }: { part: keyof Layout; value: number; onDrag: (v: number) => void; onDone: (v: number) => void; label: string }) {
  const { colors } = useTheme();
  const start = useRef({ x: 0, v: 0 });
  const [active, setActive] = useState(false);
  const [lo, hi] = LAYOUT_LIMITS[part];
  const clamp = (v: number) => Math.round(Math.min(hi, Math.max(lo, v)));
  const last = useRef(value);
  return (
    <View
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: lo, max: hi, now: value }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => onDone(clamp(value + (e.nativeEvent.actionName === "increment" ? 20 : -20)))}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={(e) => {
        start.current = { x: e.nativeEvent.pageX, v: value };
        last.current = value;
        setActive(true);
      }}
      onResponderMove={(e) => {
        last.current = clamp(start.current.v + e.nativeEvent.pageX - start.current.x);
        onDrag(last.current);
      }}
      onResponderRelease={() => {
        setActive(false);
        onDone(last.current);
      }}
      onResponderTerminate={() => {
        setActive(false);
        onDone(last.current);
      }}
      style={{ width: 12, alignSelf: "stretch", alignItems: "center", justifyContent: "center", cursor: "col-resize", userSelect: "none" } as never}
    >
      <View style={{ width: active ? 4 : 3, height: active ? 80 : 44, borderRadius: 3, backgroundColor: active ? colors.accent : colors.line }} />
    </View>
  );
}

/**
 * 広い画面なら左のメニュー・真ん中の列・右の列で包む（nav が false のとき＝ログイン前は真ん中の列だけ）。狭ければそのまま。
 * 列のあいだのつまみを引くと、それぞれの幅を変えられる（設定 → 見た目で元に戻せる）
 */
export function WideFrame({ children, nav }: { children: ReactNode; nav: boolean }) {
  const { wide, xwide } = useWide();
  const saved = usePrefs((s) => s.layout);
  const setLayout = usePrefs((s) => s.setLayout);
  // 引いているあいだは、ここだけで幅を変える（離したときに保存する）
  const [draft, setDraft] = useState<Partial<Layout>>({});
  const layout = { ...saved, ...draft };
  const handle = (part: keyof Layout, label: string) => (
    <ResizeHandle
      part={part}
      value={layout[part]}
      label={label}
      onDrag={(v) => setDraft((d) => ({ ...d, [part]: v }))}
      onDone={(v) => {
        setLayout({ [part]: v });
        setDraft({});
      }}
    />
  );
  if (!wide) return <>{children}</>;
  return (
    <View className="flex-1 flex-row justify-center bg-page">
      {nav ? <SideNav width={layout.nav} /> : null}
      {nav ? handle("nav", t("左のメニューの幅")) : null}
      {/* Misskey と同じく、地の上に角の丸いパネルとして真ん中の列を置く */}
      <View className="my-[10px] overflow-hidden rounded-[16px] border border-line bg-panel" style={{ width: layout.column, flexShrink: 1, boxShadow: "0 2px 12px rgba(30,20,50,0.06)" }}>
        {children}
      </View>
      {nav ? handle("column", t("真ん中の列の幅")) : null}
      {nav && xwide ? (
        <>
          <RightRail width={layout.rail} />
          {handle("rail", t("右の列の幅"))}
        </>
      ) : null}
    </View>
  );
}
