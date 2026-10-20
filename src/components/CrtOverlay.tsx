import { StyleSheet, View } from "react-native";
import Svg, { Defs, Pattern, Rect } from "react-native-svg";

import { usePrefs } from "@/lib/prefs";

/**
 * ブラウン管効果。写真や長い文が見づらくならないよう、見本（縁 0.85・走査線 0.22）より少し弱めにしている。画面の縁を暗くする内側の影と、1px の暗い線を 3px 間隔で重ねた走査線。
 * 触れても下の画面に届くよう pointerEvents="none"。設定でオフにできる。
 */
export function CrtOverlay() {
  const crt = usePrefs((s) => s.crt);
  if (!crt) return null;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 50 }]}>
      <View style={[StyleSheet.absoluteFill, { boxShadow: "inset 0 0 120px rgba(0,0,0,0.6)" }]} />
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <Pattern id="scanlines" width="3" height="3" patternUnits="userSpaceOnUse">
            <Rect x="0" y="0" width="3" height="1" fill="rgba(0,0,0,0.12)" />
          </Pattern>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#scanlines)" />
      </Svg>
    </View>
  );
}
