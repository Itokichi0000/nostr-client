import { useEffect, useState, type Ref } from "react";
import { Animated, Easing, Platform, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { useTheme } from "@/theme/ThemeProvider";
import { CURVE, DURATION, cssCurve } from "./motionTokens";

/**
 * 打っているあいだの地と縁（淡いオレンジ）。ぱっと替えず、ふわっと浮かぶ（Soft Appear）。
 * 欄の地（chip）の上に、白い地とオレンジの縁の板を重ね、その濃さだけを動かす（色そのものは動かさない）。
 * iPhone・Android は React Native の Animated（useNativeDriver。画面の側で動く）、Web は CSS の transition
 */
function FocusLayer({ on }: { on: boolean }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const [v] = useState(() => new Animated.Value(on ? 1 : 0));
  useEffect(() => {
    if (Platform.OS === "web") return;
    v.stopAnimation();
    if (reduced) v.setValue(on ? 1 : 0);
    else Animated.timing(v, { toValue: on ? 1 : 0, duration: DURATION.crossfade, easing: Easing.bezier(CURVE.out[0], CURVE.out[1], CURVE.out[2], CURVE.out[3]), useNativeDriver: true }).start();
  }, [on, reduced, v]);
  // 外の View の縁（1.5）の上まで覆う
  const layer: ViewStyle = { position: "absolute", left: -1.5, right: -1.5, top: -1.5, bottom: -1.5, borderRadius: 14, borderWidth: 1.5, borderColor: colors.accent, backgroundColor: colors.panel };
  if (Platform.OS === "web")
    return (
      <View
        pointerEvents="none"
        style={[
          layer,
          { opacity: on ? 1 : 0 },
          reduced ? null : ({ transitionProperty: "opacity", transitionDuration: `${DURATION.crossfade}ms`, transitionTimingFunction: cssCurve(CURVE.out) } as unknown as ViewStyle),
        ]}
      />
    );
  return <Animated.View pointerEvents="none" style={[layer, { opacity: v }]} />;
}

/** 入力欄。薄い地の角丸。打っているあいだは、ブラウザの黒い枠の代わりに淡いオレンジの縁を出す（ふわっと） */
export function TextField({ className = "", onFocus, onBlur, ref, ...rest }: TextInputProps & { className?: string; ref?: Ref<TextInput> }) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View
      // 高さは下限だけ（文字を大きくする設定でも、文字が切れないように）
      className={`min-h-[44px] flex-row items-center rounded-[14px] px-[14px] ${className}`}
      style={{
        backgroundColor: colors.chip,
        borderWidth: 1.5,
        borderColor: "transparent",
      }}
    >
      <FocusLayer on={focused} />
      <TextInput
        ref={ref}
        placeholderTextColor={colors.sub}
        selectionColor={colors.accent}
        // Android の入力欄に出る下線を消す（縁は外の View で出している）
        underlineColorAndroid="transparent"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        // position: relative：Web 版では、打っているあいだの板（absolute）より上に描く（ないと、板が入力の文字を隠す）
        style={{ position: "relative", flex: 1, minWidth: 0, color: colors.fg, fontSize: 15, padding: 0, outlineWidth: 0, outlineStyle: "none" as never }}
        {...rest}
      />
    </View>
  );
}
