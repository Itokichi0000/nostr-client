import type { BottomTabBarProps } from "expo-router/js-tabs";
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWide } from "@/hooks/useWide";
import { useAccountSwitcher } from "./account/switcher";
import { feedback } from "@/lib/feedback";
import { useAccount, useCanSign } from "@/nostr/account";
import { useNewAlertCount } from "@/nostr/alerts";
import { useUnreadTotal } from "@/nostr/dm/store";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { Avatar } from "./Avatar";
import { explainReadonly } from "./note/noteMenu";
import { Icon, type IconName } from "./icons/Icon";
import { Txt } from "./Txt";

/** 下のメニューの並び（ルート名 → 表示） */
const TABS: { name: string; label: string; icon: IconName | "avatar" }[] = [
  { name: "me", label: "メニュー", icon: "avatar" },
  { name: "index", label: "ホーム", icon: "home" },
  { name: "alerts", label: "通知", icon: "bell" },
  { name: "dm", label: "DM", icon: "mail" },
];

/** 炎の形の投稿ボタン（左下の角だけ尖らせる） */
export function FlameButton({ onPress, size = 56 }: { onPress: () => void; size?: number }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="投稿する（のろしを上げる）"
      onPress={onPress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? colors.deep : colors.accent,
        // Misskey の投稿ボタンと同じ、アクセントの色のグラデーションの丸
        experimental_backgroundImage: `linear-gradient(135deg, ${colors.accent}, ${colors.deep})`,
        boxShadow: `0 6px 18px ${withAlpha(colors.accent, 0.45)}`,
        transform: [{ scale: pressed ? 0.94 : 1 }],
      })}
    >
      <Icon name="flame" size={size * 0.5} tone="panel" />
    </Pressable>
  );
}

/** 下のメニュー（メニュー・ホーム・通知・DM）と、右の炎の投稿ボタン */
export function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  // 広い画面では左のメニュー（WideFrame）を使う
  const { wide } = useWide();
  const me = useAccount((s) => s.pubkey);
  const openAccounts = useAccountSwitcher();
  const canSign = useCanSign();
  const badges: Record<string, number> = { dm: useUnreadTotal(), alerts: useNewAlertCount() };
  const bottom = Math.max(insets.bottom, 10);
  if (wide) return null;

  return (
    <View
      accessibilityRole="tablist"
      className="flex-row items-start bg-panel px-[10px]"
      style={{ paddingTop: 6, paddingBottom: bottom, height: 60 + bottom, boxShadow: "0 -4px 18px rgba(60,30,90,0.07)" }}
    >
      {TABS.map((tab) => {
        const index = state.routes.findIndex((r) => r.name === tab.name);
        const route = state.routes[index];
        if (!route) return null;
        const focused = state.index === index;
        const badge = badges[tab.name];

        const onPress = () => {
          const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) {
            feedback.tap();
            navigation.navigate(route.name);
          }
        };

        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={`${tab.label}${badge ? `、未読 ${badge}` : ""}`}
            accessibilityHint={tab.name === "me" ? "長押しでアカウントを切り替え" : undefined}
            onPress={onPress}
            onLongPress={tab.name === "me" ? openAccounts : undefined}
            className="flex-1 items-center gap-[3px]"
          >
            {/* 選んでいるタブは、アイコンの後ろに淡いオレンジの丸い地を敷く */}
            <View className={`h-[32px] w-[52px] items-center justify-center rounded-full ${focused ? "bg-soft" : ""}`}>
              {tab.icon === "avatar" ? (
                me ? (
                  <Avatar pubkey={me} size={26} border={focused ? "accent" : "line"} />
                ) : (
                  <Icon name="user" size={25} tone={focused ? "accent" : "sub"} />
                )
              ) : (
                <Icon name={tab.icon} size={25} tone={focused ? "accent" : "sub"} weight={focused ? 2.3 : 1.9} />
              )}
              {badge ? (
                <View className="absolute left-[30px] top-[-3px] h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-panel bg-hot px-[4px]">
                  <Txt tone="panel" className="text-[10.5px] font-bold">
                    {badge > 99 ? "99+" : badge}
                  </Txt>
                </View>
              ) : null}
            </View>
            <Txt tone={focused ? "accent" : "sub"} className={`text-[10px] ${focused ? "font-bold" : ""}`} numberOfLines={1}>
              {tab.label}
            </Txt>
          </Pressable>
        );
      })}
      {/* 読み取り専用のときも出しておき、押したら署名方式でのログインを案内する（消すと投稿のしかたがわからなくなる） */}
      <View style={{ marginTop: -14, marginLeft: 4 }}>
        <FlameButton onPress={canSign ? () => router.push("/compose") : explainReadonly} />
      </View>
    </View>
  );
}
