import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { useConnectedRelays } from "@/hooks/useRelayCount";
import { Icon, type IconName } from "../icons/Icon";
import { Txt } from "../Txt";

/** 設定のまとまり。まとまりの間は地の色の帯で区切る（iOS の設定と同じ並び） */
export function Section({ title, children }: { no?: string; title: string; children: ReactNode }) {
  return (
    <>
      <View className="gap-[10px] px-[16px] py-[14px]">
        <Txt round accessibilityRole="header" className="text-[16px]">
          {title}
        </Txt>
        {children}
      </View>
      <View className="h-[8px] bg-page" />
    </>
  );
}

/** まとまりの位置を覚える（設定の上の「目次」から、そのまとまりへ送るため） */
export const GroupPositions = createContext<((title: string, y: number) => void) | null>(null);

/** まとまりの見出しを出すか（設定の画面は、上の見出しに名前が出ているので出さない） */
export const GroupTitle = createContext(true);

/** 設定画面のまとまり：角の丸いカード。見出しの左に小さなアイコン */
export function Group({ title, icon, children }: { title: string; icon: IconName; children: ReactNode }) {
  const register = useContext(GroupPositions);
  const showTitle = useContext(GroupTitle);
  return (
    <View
      onLayout={register ? (e) => register(title, e.nativeEvent.layout.y) : undefined}
      className="mx-[12px] mb-[12px] gap-[10px] rounded-[18px] border border-line bg-panel px-[14px] py-[14px]"
    >
      {showTitle ? (
        <View className="flex-row items-center gap-[8px]">
          <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-soft">
            <Icon name={icon} size={16} tone="accent" />
          </View>
          <Txt round accessibilityRole="header" className="text-[16px]">
            {title}
          </Txt>
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function Note({ children, tone = "sub" }: { children: ReactNode; tone?: "sub" | "hot" | "accent" }) {
  return (
    <Txt tone={tone} className="text-[12px] leading-[18px]">
      {children}
    </Txt>
  );
}

/** リレーにつながっているか（URL の表記ゆれをそろえて比べる） */
export function useIsConnected(): (url: string) => boolean {
  const list = useConnectedRelays();
  const set = useMemo(() => new Set(list), [list]);
  return useCallback(
    (url: string) => {
      try {
        return set.has(normalizeRelayUrl(url));
      } catch {
        return false;
      }
    },
    [set],
  );
}

export function RelayRow({
  url,
  label,
  connected,
  onLabelPress,
  onRemove,
}: {
  url: string;
  label?: string;
  connected: boolean;
  onLabelPress?: () => void;
  onRemove?: () => void;
}) {
  return (
    <View className="flex-row items-center gap-[8px]">
      {/* 点の色だけに頼らず、文字でも状態を出す */}
      <View accessible accessibilityLabel={connected ? "接続中" : "未接続"} className="w-[42px] flex-row items-center gap-[4px]">
        <View className={`h-[8px] w-[8px] rounded-full ${connected ? "bg-[#3fb27f]" : "border border-sub"}`} />
        <Txt tone={connected ? "fg" : "sub"} className="text-[10px]" style={connected ? { color: "#3fb27f" } : undefined}>
          {connected ? "接続中" : "未接続"}
        </Txt>
      </View>
      {/* 押すとリレーの情報（NIP-11）を開く */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${url.replace(/^wss?:\/\//, "").replace(/\/$/, "")} の情報`}
        onPress={() => router.push({ pathname: "/relay-info", params: { url } })}
        hitSlop={6}
        className="flex-1 flex-row items-center gap-[4px]"
      >
        <Txt className="shrink text-[14px]" numberOfLines={1}>
          {url.replace(/^wss?:\/\//, "").replace(/\/$/, "")}
        </Txt>
        <Icon name="chevron-right" size={13} tone="sub" />
      </Pressable>
      {label ? (
        // 押せる札は、まわりも押せるようにする（小さな札だけでは指で押しにくかった）
        <Pressable
          disabled={!onLabelPress}
          onPress={onLabelPress}
          hitSlop={8}
          accessibilityRole={onLabelPress ? "button" : "text"}
          accessibilityHint={onLabelPress ? "押すと read / write / read+write を切り替えます" : undefined}
          className={`rounded-full px-[8px] py-[2px] ${onLabelPress ? "bg-soft" : "bg-chip"}`}
        >
          <Txt tone={onLabelPress ? "accent" : "sub"} className="text-[11px] font-bold">
            {label}
          </Txt>
        </Pressable>
      ) : null}
      {onRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${url} を外す`} hitSlop={10} onPress={onRemove}>
          <Icon name="close" size={16} tone="sub" />
        </Pressable>
      ) : null}
    </View>
  );
}

export function isRelayUrl(s: string): boolean {
  return /^wss?:\/\/[^\s]+$/.test(s.trim());
}
