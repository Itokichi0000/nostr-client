import { useEffect, useState, type Ref } from "react";
import { Animated, Easing, Platform, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { useTheme } from "@/theme/ThemeProvider";
import { Icon, type IconName } from "./icons/Icon";
import { CURVE, DURATION, cssCurve } from "./motionTokens";

/** 入力欄。薄い地の角丸。打っているあいだは、ブラウザの黒い枠の代わりに淡いオレンジの縁を出す（FocusRing） */
export function TextField({ className = "", icon, surface = "chip", onFocus, onBlur, ref, ...rest }: TextInputProps & {
  className?: string;
  icon?: IconName;
  surface?: "chip" | "panel";
  ref?: Ref<TextInput>;
}) {
  const { colors, light } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View
      // 高さは下限だけ（文字を大きくする設定でも、文字が切れないように）
      className={`min-h-[44px] flex-row items-center rounded-[14px] px-[14px] ${className}`}
      style={{ backgroundColor: colors[surface], borderWidth: 1.5, borderColor: surface === "panel" ? colors.line : "transparent" }}
    >
      <FocusRing on={focused} radius={14} />
      {icon ? (
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: "relative", marginRight: 8 }}>
          <Icon name={icon} size={17} tone="sub" />
        </View>
      ) : null}
      <TextInput
        ref={ref}
        placeholderTextColor={colors.sub}
        selectionColor={colors.accent}
        // Android の入力欄に出る下線を消す（縁は外の View で出している）
        underlineColorAndroid="transparent"
        // iPhone のキーボードをアプリの明るさに合わせる（端末がライトでアプリがダークのとき、白いキーボードが浮かないように）
        keyboardAppearance={light ? "light" : "dark"}
        // 文字をいちばん大きくしても、欄の中で虫めがねより大きく浮かない上限（さがす画面の欄と同じ）。呼ぶ側で上書きできる
        maxFontSizeMultiplier={1.3}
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
        // position: relative：Web 版では、打っているあいだの板（FocusRing、absolute）より上に描く（ないと、板が入力の文字を隠す）
        style={{ position: "relative", flex: 1, minWidth: 0, color: colors.fg, fontSize: 15, padding: 0, outlineWidth: 0, outlineStyle: "none" as never }}
        {...rest}
      />
    </View>
  );
}

/**
 * 打っているあいだの縁と明るい地。押した瞬間にぱっと替わらず、すっと浮かび上がる（打ち終わるとすっと戻る）。
 * 入れもの（縁の太さ 1.5・角の丸み radius）の最初の子に置く。縁と地を重ねた 1 枚を、薄さだけで出し入れする。
 * あとに置く入力欄（TextInput）には position: "relative" を付ける（Web 版で、板が入力の文字の上に描かれないように）
 * （iPhone・Android は画面の側で動かす useNativeDriver、Web は CSS の transition）
 */
export function FocusRing({ on, radius }: { on: boolean; radius: number }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const [lit] = useState(() => new Animated.Value(on ? 1 : 0));
  useEffect(() => {
    if (Platform.OS === "web") return;
    lit.stopAnimation();
    if (reduced) {
      lit.setValue(on ? 1 : 0);
      return;
    }
    const a = Animated.timing(lit, {
      toValue: on ? 1 : 0,
      duration: DURATION.crossfade,
      easing: Easing.bezier(CURVE.out[0], CURVE.out[1], CURVE.out[2], CURVE.out[3]),
      useNativeDriver: true,
    });
    a.start();
    return () => a.stop();
  }, [on, reduced, lit]);
  // 入れものの縁の上にぴったり重ねる
  const ring: ViewStyle = {
    position: "absolute",
    left: -1.5,
    right: -1.5,
    top: -1.5,
    bottom: -1.5,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.accent,
    backgroundColor: colors.panel,
  };
  if (Platform.OS === "web") return <View pointerEvents="none" style={[ring, { opacity: on ? 1 : 0 }, reduced ? null : WEB_FADE]} />;
  return <Animated.View pointerEvents="none" style={[ring, { opacity: lit }]} />;
}

/** Web：縁と地をすっと出し入れする */
const WEB_FADE = { transitionProperty: "opacity", transitionDuration: `${DURATION.crossfade}ms`, transitionTimingFunction: cssCurve(CURVE.out) } as unknown as ViewStyle;
