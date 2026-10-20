// Web 版。react-native-web の Alert.alert は何もしないので、ブラウザの confirm / alert で出す。
// ボタンは「やめる（cancel）」と、実行するボタン 1 つまでの形だけを使っている
import type { AlertButton } from "react-native";

export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[]) {
    const text = message ? `${title}\n\n${message}` : title;
    const action = buttons?.find((b) => b.style !== "cancel");
    const cancel = buttons?.find((b) => b.style === "cancel");
    if (!action || !cancel) {
      globalThis.alert(text);
      action?.onPress?.();
      return;
    }
    if (globalThis.confirm(text)) action.onPress?.();
    else cancel.onPress?.();
  },
};
