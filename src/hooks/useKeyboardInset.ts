import { useEffect, useState } from "react";
import { Keyboard, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * キーボードに隠れないよう、画面の下に足す余白。
 * iOS のシート（presentation: "modal"）の中では KeyboardAvoidingView がシートの位置を考えずに計算し、
 * 下の操作ボタンがキーボードに隠れるので、キーボードの高さから直接決める。
 * 画面の下はホームインジケーターの分（ScreenFrame が足している）を引く
 */
export function useKeyboardInset(): number {
  const insets = useSafeAreaInsets();
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const show = Keyboard.addListener("keyboardWillShow", (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardWillHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return Math.max(0, height - insets.bottom);
}
