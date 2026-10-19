import type { TabTriggerSlotProps } from "expo-router/ui";
import { Pressable, View, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "./Txt";

/** 下部メニューの外枠（TabList の asChild で受け取る） */
export function TabBar({ style, children, ...props }: ViewProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      {...props}
      accessibilityRole="tablist"
      style={[
        style,
        {
          flexDirection: "row",
          justifyContent: "flex-start",
          minHeight: 70,
          // ホームバーのある iPhone では見本どおり 22 の余白を取る
          paddingBottom: insets.bottom > 0 ? 22 : 0,
          borderTopWidth: 2,
          borderTopColor: colors.encre,
          backgroundColor: colors.bgLo,
        },
      ]}
    >
      {children}
    </View>
  );
}

type TabButtonProps = Omit<TabTriggerSlotProps, "style" | "children" | "ref"> & {
  no: string;
  label: string;
  caption: string;
  first?: boolean;
  /** 未読数（DM・Alerts）。0 なら出さない */
  badge?: number;
};

/** 下部メニューの1マス：番号、英語ラベル、日本語の補足。選択中は encre で塗りつぶす */
export function TabButton({ isFocused, no, label, caption, first, badge, ...props }: TabButtonProps) {
  const { colors } = useTheme();
  const on = !!isFocused;

  return (
    <Pressable
      {...props}
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${label} ${caption}${badge ? ` 未読${badge}` : ""}`}
      style={{
        flex: 1,
        gap: 1,
        paddingVertical: 8,
        paddingHorizontal: 10,
        backgroundColor: on ? colors.encre : "transparent",
        borderLeftWidth: first || on ? 0 : 1,
        borderLeftColor: colors.line,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Txt size={11} color={on ? "papier" : "braise"} maxFontSizeMultiplier={1.2}>
          {no}
        </Txt>
        {badge ? (
          <Txt
            size={11}
            color="creme"
            maxFontSizeMultiplier={1.2}
            style={{ backgroundColor: colors.braise, paddingHorizontal: 4 }}
          >
            {String(badge)}
          </Txt>
        ) : null}
      </View>
      <Txt
        variant="pixel"
        size={24}
        color={on ? "papier" : "creme"}
        numberOfLines={1}
        maxFontSizeMultiplier={1}
        style={{ lineHeight: 26 }}
      >
        {label}
      </Txt>
      <Txt size={10} color={on ? "papier" : "dim"} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {caption}
      </Txt>
    </Pressable>
  );
}
