// 色のグラデーションの地。iPhone 版（React Native 0.76 以降）は experimental_backgroundImage、
// Web 版・Mac 版（react-native-web）はそれを知らないので、CSS の background-image をそのまま渡す
import { Platform, type ViewStyle } from "react-native";

export function gradient(css: string): ViewStyle {
  return (Platform.OS === "web" ? { backgroundImage: css } : { experimental_backgroundImage: css }) as ViewStyle;
}
