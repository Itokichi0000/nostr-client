import type { BottomTabBarProps } from "expo-router/js-tabs";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Txt } from "./Txt";

export type TabMeta = { no: string; label: string; sub: string; badge?: number };

/** ルート名 → 下部メニューの表示 */
export const TAB_META: Record<string, TabMeta> = {
  index: { no: "01", label: "Feed", sub: "ホーム" },
  dm: { no: "02", label: "DM", sub: "メッセージ" },
  alerts: { no: "03", label: "Alerts", sub: "通知" },
  me: { no: "04", label: "Me", sub: "プロフィール" },
};

/** 下部メニュー（高さ 92、下に 22 の余白）。選択中のマスは encre で塗りつぶす */
export function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  // 見本は下に 22 の余白。ホームインジケーターのある機種ではそれより狭くしない
  const bottom = Math.max(22, insets.bottom);

  return (
    <View
      accessibilityRole="tablist"
      className="flex-row border-t-2 border-encre bg-bg-lo"
      style={{ height: 70 + bottom, paddingBottom: bottom }}
    >
      {state.routes.map((route, i) => {
        const meta = TAB_META[route.name];
        if (!meta) return null;
        const focused = state.index === i;

        const onPress = () => {
          const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
        };

        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={`${meta.no} ${meta.label} ${meta.sub}${meta.badge ? `、未読 ${meta.badge}` : ""}`}
            onPress={onPress}
            className={`flex-1 gap-[1px] px-[10px] py-[8px] ${focused ? "bg-encre" : ""} ${i > 0 && !focused ? "border-l border-line" : ""}`}
          >
            <View className="flex-row items-center gap-[4px]">
              <Txt tone={focused ? "papier" : "braise"} className="text-[11px]">
                {meta.no}
              </Txt>
              {meta.badge ? (
                <View className="bg-braise px-[4px]">
                  <Txt className="text-[11px]">{meta.badge}</Txt>
                </View>
              ) : null}
            </View>
            <Txt pixel tone={focused ? "papier" : "creme"} className="text-[24px] leading-[23px]" numberOfLines={1}>
              {meta.label}
            </Txt>
            <Txt tone={focused ? "papier" : "dim"} className="text-[10px]" numberOfLines={1}>
              {meta.sub}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}
