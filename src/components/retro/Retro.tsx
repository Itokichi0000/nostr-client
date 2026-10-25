// Mac 版のレトロ表示の部品：窓・ボタン・窪み・下の欄。中身の色はテーマに関係なく固定（昔の Windows の灰色）
import { useState, type ReactNode } from "react";
import { Pressable, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";

import { gradient } from "@/lib/gradient";
import { usePrefs } from "@/lib/prefs";
import { DARK, DROP, FACE, FIELD, INK, PRESSED, RAISED, STATUS, SUNKEN, titleBar } from "./bevel";

/** ドットの書体の文字（レトロ表示の見出し・ボタン・下の欄） */
export function DotText({ style, children, numberOfLines, accessibilityRole }: { style?: StyleProp<TextStyle>; children: ReactNode; numberOfLines?: number; accessibilityRole?: "header" }) {
  return (
    <Text numberOfLines={numberOfLines} accessibilityRole={accessibilityRole} className="font-dot" style={[{ color: INK, fontSize: 13 }, style]}>
      {children}
    </Text>
  );
}

type ButtonProps = {
  onPress?: () => void;
  onLongPress?: () => void;
  /** へこんだまま（選んでいる・自分が押した） */
  down?: boolean;
  /** 地の色（自分が押したスタンプなど） */
  fill?: string;
  label?: string;
  children?: ReactNode;
  a11y: string;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  onHoverIn?: () => void;
  onHoverOut?: () => void;
  role?: "button" | "tab" | "link";
  selected?: boolean;
};

/** 出っ張ったボタン。押しているあいだと down のときはへこむ */
export function RetroButton({ onPress, onLongPress, down, fill, label, children, a11y, style, disabled, onHoverIn, onHoverOut, role = "button", selected }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={a11y}
      accessibilityState={{ disabled, selected: selected ?? down }}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={300}
      onHoverIn={onHoverIn}
      onHoverOut={onHoverOut}
      style={({ pressed }) => [
        {
          minHeight: 28,
          paddingHorizontal: 10,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          backgroundColor: fill ?? FACE,
          boxShadow: pressed || down ? PRESSED : RAISED,
          opacity: disabled ? 0.55 : 1,
        },
        style,
      ]}
    >
      {label ? <DotText>{label}</DotText> : null}
      {children}
    </Pressable>
  );
}

/** 窪み（白い地。画像・本文・入力欄を入れる） */
export function Sunken({ children, style, fill = FIELD }: { children: ReactNode; style?: StyleProp<ViewStyle>; fill?: string }) {
  return <View style={[{ backgroundColor: fill, padding: 2, boxShadow: SUNKEN }, style]}>{children}</View>;
}

/** 下の欄の小さな窪み（文字だけ） */
export function StatusCell({ children, grow }: { children: ReactNode; grow?: boolean }) {
  return (
    <View style={{ flexGrow: grow ? 1 : 0, flexShrink: grow ? 1 : 0, paddingHorizontal: 6, paddingVertical: 2, boxShadow: STATUS, minWidth: 0 }}>
      <DotText style={{ fontSize: 12 }} numberOfLines={1}>
        {children}
      </DotText>
    </View>
  );
}

type Glyph = "min" | "max" | "close";

function TitleGlyph({ kind }: { kind: Glyph }) {
  if (kind === "min") return <View style={{ width: 8, height: 2, backgroundColor: INK, marginTop: 6 }} />;
  if (kind === "max") return <View style={{ width: 9, height: 8, borderWidth: 1, borderTopWidth: 2, borderColor: INK }} />;
  return (
    <Svg width={8} height={7} viewBox="0 0 8 7">
      <Path d="M0 0h2v1h1v1h2V1h1V0h2v1H7v1H6v1H5v1h1v1h1v1h1v1H6V6H5V5H3v1H2v1H0V6h1V5h1V4h1V3H2V2H1V1H0z" fill={INK} />
    </Svg>
  );
}

function TitleButton({ kind, onPress, a11y }: { kind: Glyph; onPress: () => void; a11y: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 20,
        height: 18,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: FACE,
        boxShadow: pressed ? PRESSED : RAISED,
        marginLeft: kind === "close" ? 2 : 0,
      })}
    >
      <TitleGlyph kind={kind} />
    </Pressable>
  );
}

type WindowProps = {
  title: string;
  /** タイトルの左の小さな絵（アイコン・アバター） */
  icon?: ReactNode;
  /** 選んでいる窓（タイトルバーに色が付く） */
  active?: boolean;
  onMinimize?: () => void;
  onMaximize?: () => void;
  onClose?: () => void;
  minimizeLabel?: string;
  maximizeLabel?: string;
  closeLabel?: string;
  /** いちばん下の欄（左から順に。最初のものが伸びる） */
  status?: ReactNode[];
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** 窓の影を落とす */
  shadow?: boolean;
};

/** 昔の Windows の窓（灰色の立体の枠・タイトルバー・＿□×・下の欄） */
export function RetroWindow({
  title,
  icon,
  active = true,
  onMinimize,
  onMaximize,
  onClose,
  minimizeLabel = "たたむ",
  maximizeLabel = "大きくして見る",
  closeLabel = "閉じる",
  status,
  children,
  style,
  shadow = true,
}: WindowProps) {
  const bar = usePrefs((s) => s.retroTitle);
  return (
    <View style={[{ backgroundColor: FACE, padding: 3, boxShadow: shadow ? `${RAISED}, ${DROP}` : RAISED }, style]}>
      <View style={{ height: 24, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 5, paddingRight: 3, ...gradient(titleBar(bar, active)) }}>
        {icon}
        <DotText style={{ flex: 1, color: "#ffffff", fontSize: 13 }} numberOfLines={1} accessibilityRole="header">
          {title}
        </DotText>
        {onMinimize ? <TitleButton kind="min" onPress={onMinimize} a11y={minimizeLabel} /> : null}
        {onMaximize ? <TitleButton kind="max" onPress={onMaximize} a11y={maximizeLabel} /> : null}
        {onClose ? <TitleButton kind="close" onPress={onClose} a11y={closeLabel} /> : null}
      </View>
      {children}
      {status && status.length > 0 ? (
        <View style={{ flexDirection: "row", gap: 2, paddingTop: 3, paddingHorizontal: 1 }}>
          {status.map((s, i) => (
            <StatusCell key={i} grow={i === 0}>
              {s}
            </StatusCell>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** マウスを乗せているか（吹き出しを出す） */
export function useHover(): [boolean, { onHoverIn: () => void; onHoverOut: () => void }] {
  const [hover, setHover] = useState(false);
  return [hover, { onHoverIn: () => setHover(true), onHoverOut: () => setHover(false) }];
}

/** ヘルプの黄色い吹き出し */
export function Tooltip({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View
      pointerEvents="none"
      accessibilityRole="text"
      style={[
        {
          position: "absolute",
          zIndex: 50,
          paddingHorizontal: 8,
          paddingVertical: 5,
          backgroundColor: "#ffffe1",
          borderWidth: 1,
          borderColor: DARK,
          boxShadow: "2px 2px 0 rgba(0, 0, 0, 0.3)",
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
