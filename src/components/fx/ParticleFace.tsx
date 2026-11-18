// 粒 1 つの見た目（丸・紙吹雪の四角・煙のかたまり・コイン・絵文字）。動かすのは FxLayer（iPhone・Android と Web で別）
import { Text, View } from "react-native";

import type { Particle } from "./particles";

const COIN_EDGE = "#c98a00";

export function ParticleFace({ p }: { p: Particle }) {
  if (p.shape === "glyph")
    return (
      <Text allowFontScaling={false} style={{ fontSize: p.size * 0.86, lineHeight: p.size, width: p.size * 1.3, height: p.size, textAlign: "center" }}>
        {p.glyph}
      </Text>
    );
  if (p.shape === "rect") return <View style={{ width: p.size, height: p.size * 0.62, borderRadius: 2, backgroundColor: p.color }} />;
  if (p.shape === "coin")
    return (
      <View style={{ width: p.size, height: p.size, borderRadius: p.size / 2, backgroundColor: p.color, borderWidth: 2, borderColor: COIN_EDGE, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: p.size * 0.28, height: p.size * 0.28, borderRadius: p.size * 0.14, backgroundColor: COIN_EDGE, opacity: 0.55 }} />
      </View>
    );
  // 丸（火の粉）・煙のかたまり
  return <View style={{ width: p.size, height: p.size, borderRadius: p.size / 2, backgroundColor: p.color }} />;
}

/** 粒を置くところ（粒の真ん中が x, y に来るように） */
export function particleBox(p: Particle): { position: "absolute"; left: number; top: number; width: number; height: number; alignItems: "center"; justifyContent: "center" } {
  const w = p.shape === "glyph" ? p.size * 1.3 : p.size;
  return { position: "absolute", left: p.x - w / 2, top: p.y - p.size / 2, width: w, height: p.size, alignItems: "center", justifyContent: "center" };
}
