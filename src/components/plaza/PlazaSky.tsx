// 広場の上に重ねる空の演出：縁日の夜の花火と、冬の雪。画面に固定して重ね（広場をすべらせても動かない）、押すのはじゃましない。
// 動きは PlazaMotion（iPhone・Android は Reanimated、Web はブラウザの CSS。ずっと動くので Web で JavaScript を動かさない）。
// ほかの画面を開いているあいだ・アプリが裏にあるあいだは止める（paused）
import { memo, useMemo } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { seeded } from "./plazaModel";
import { BurstLoop, FallLoop } from "./PlazaMotion";

const BURST = 120;

/** ドットの花火 1 つ（まわりの粒と、内側の小さな輪） */
function Burst({ color, inner }: { color: string; inner: string }) {
  // 色ごとに 1 本の path
  const [outer, core] = useMemo(() => {
    const sq = (x: number, y: number, s: number) => `M${Math.round(x - s / 2)} ${Math.round(y - s / 2)}h${s}v${s}h${-s}z`;
    let a1 = "";
    let a2 = "";
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      a1 += sq(60 + Math.cos(a) * 50, 60 + Math.sin(a) * 50, 6) + sq(60 + Math.cos(a) * 36, 60 + Math.sin(a) * 36, 4);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      a2 += sq(60 + Math.cos(a) * 18, 60 + Math.sin(a) * 18, 4);
    }
    return [a1, a2];
  }, []);
  return (
    <Svg width={BURST} height={BURST}>
      <Path d={outer} fill={color} />
      <Path d={core} fill={inner} />
    </Svg>
  );
}

const BURSTS = [
  { left: 0.18, top: 0.1, color: "#ff5a7a", inner: "#ffe066", delay: 400, period: 6200 },
  { left: 0.68, top: 0.05, color: "#66d9ff", inner: "#ffffff", delay: 2600, period: 7400 },
  { left: 0.44, top: 0.22, color: "#ffd24a", inner: "#ff8a4a", delay: 4700, period: 8300 },
];

/** 縁日の夜の花火（ときどき、3 か所で順に） */
export const Fireworks = memo(function Fireworks({ width, height, paused }: { width: number; height: number; paused: boolean }) {
  return (
    <View testID="plaza-fireworks" pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width, height: Math.min(height, 420), zIndex: 9000, overflow: "hidden" }}>
      {BURSTS.map((b, i) => (
        <View key={i} style={{ position: "absolute", left: width * b.left - BURST / 2 + 60, top: Math.min(height, 420) * b.top + 40 }}>
          <BurstLoop delay={b.delay} period={b.period} paused={paused}>
            <Burst color={b.color} inner={b.inner} />
          </BurstLoop>
        </View>
      ))}
    </View>
  );
});

/** 冬の雪（白い粒が、ゆっくり降る） */
export const Snowfall = memo(function Snowfall({ width, height, paused }: { width: number; height: number; paused: boolean }) {
  // 2 枚分の粒を 1 本の path に
  const d = useMemo(() => {
    const rand = seeded(Math.round(width) * 31 + Math.round(height));
    const n = Math.round((width * height) / 9000);
    let out = "";
    for (let i = 0; i < n; i++) {
      const x = Math.round(rand() * width);
      const y = Math.round(rand() * height);
      const s = rand() < 0.3 ? 6 : 4;
      out += `M${x} ${y}h${s}v${s}h${-s}zM${x} ${y + height}h${s}v${s}h${-s}z`;
    }
    return out;
  }, [width, height]);
  if (width <= 0 || height <= 0) return null;
  return (
    <View testID="plaza-snow" pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width, height, zIndex: 9000, overflow: "hidden" }}>
      <FallLoop height={height} period={16000} paused={paused}>
        <Svg width={width} height={height * 2}>
          <Path d={d} fill="#ffffff" opacity={0.85} />
        </Svg>
      </FallLoop>
    </View>
  );
});
