import type { ReactNode } from "react";
import { View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "./Txt";

type Props = {
  /** 中央のファイル名風タイトル（例: home.feed） */
  title: string;
  /** 左の状態表示（例: ● live） */
  status?: string;
  children: ReactNode;
};

const SHADOW = 6;

/** 本体を入れるウィンドウ：encre の3px枠と、ぼかしなしの braise の影 */
export function Window({ title, status, children }: Props) {
  const { colors } = useTheme();

  return (
    <View style={{ flex: 1, marginTop: 4, marginLeft: 12, marginRight: 12 + SHADOW, marginBottom: 12 + SHADOW }}>
      <View
        style={{
          position: "absolute",
          top: SHADOW,
          left: SHADOW,
          right: -SHADOW,
          bottom: -SHADOW,
          backgroundColor: colors.braise,
        }}
      />
      <View style={{ flex: 1, borderWidth: 3, borderColor: colors.encre, backgroundColor: colors.papier }}>
        <View
          style={{
            height: 30,
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 10,
            borderBottomWidth: 3,
            borderBottomColor: colors.encre,
          }}
        >
          <Txt size={12} color="braise" numberOfLines={1} style={{ flex: 1 }} maxFontSizeMultiplier={1.2}>
            {status ?? ""}
          </Txt>
          <Txt size={14} numberOfLines={1} style={{ flex: 1, textAlign: "center" }} maxFontSizeMultiplier={1.2}>
            {title}
          </Txt>
          <Txt
            size={12}
            color="dim"
            style={{ flex: 1, textAlign: "right", letterSpacing: 3.6 }}
            importantForAccessibility="no"
            accessibilityElementsHidden
            maxFontSizeMultiplier={1.2}
          >
            −＋×
          </Txt>
        </View>
        <View style={{ flex: 1 }}>{children}</View>
      </View>
    </View>
  );
}
