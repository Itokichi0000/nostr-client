import { useEffect, useState } from "react";
import { Keyboard, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * キーボードに隠れないよう、画面の下に足す余白。
 * iOS のシート（presentation: "modal"）の中では KeyboardAvoidingView がシートの位置を考えずに計算し、
 * 下の操作ボタンがキーボードに隠れるので、キーボードの高さから直接決める。
 * 画面の下はホームインジケーターの分（ScreenFrame が足している）を引く。
 * Android は画面を端まで使う表示（edge-to-edge、Android 16 から必須）なので、キーボードが出ても画面は縮まない。
 * React Native が知らせる高さは、はじめからナビゲーションバーの分を引いてあるので、そのまま使う
 */
export function useKeyboardInset(): number {
  const insets = useSafeAreaInsets();
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS === "web") return;
    // Android には keyboardWill… の知らせがない
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return Platform.OS === "android" ? height : Math.max(0, height - insets.bottom);
}

/** KeyboardAvoidingView の behavior。Android も画面が縮まないので、iOS と同じく下に余白を足す（Web は何もしない） */
export const keyboardAvoidBehavior = Platform.OS === "web" ? undefined : ("padding" as const);

/**
 * 中身が ScrollView だけの画面（ログイン・設定・プロフィールの編集）の KeyboardAvoidingView の behavior。
 * iPhone では ScrollView の automaticallyAdjustKeyboardInsets に任せる（キーボードの分だけ下をあけ、押した欄が隠れていれば欄まで動かす）。
 * KeyboardAvoidingView で縮めるだけでは、押した欄がキーボードの下に隠れたままだった（小さな iPhone のログインの nsec の欄など）
 */
export const scrollKeyboardAvoidBehavior = Platform.OS === "ios" ? undefined : keyboardAvoidBehavior;
