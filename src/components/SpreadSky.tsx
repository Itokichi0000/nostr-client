// のろしの広がりの絵。夜の丘に、作者から継いだ順に左から右へ狼煙が並び、伝わった道すじをけむりの線で結ぶ。
// 開くと古い順に 1 つずつ灯っていく。「視差効果を減らす」がオンなら、はじめから全部灯す
import { router } from "expo-router";
import { memo, useEffect, useMemo, useRef } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { useSvgId } from "@/lib/svgId";
import type { SpreadNode } from "@/nostr/spread";
import { Avatar } from "./Avatar";
import { t } from "@/i18n";

/** 絵に描く人数の上限（それより多い分は下の一覧だけに出す） */
export const MAX_DRAWN = 40;

const STEP = 62;
const PAD = 34;
const H = 220;
const AVATAR = 26;

const ridge = (x: number) => H - 54 + Math.sin(x / 41) * 8 + Math.sin(x / 113) * 7;
const xOf = (i: number) => PAD + i * STEP;

/** けむりの線：伝えた人の狼煙から、継いだ人の狼煙へ空を渡る弧 */
function arcPath(from: number, to: number): string {
  const x1 = xOf(from);
  const x2 = xOf(to);
  const y1 = ridge(x1) - 22;
  const y2 = ridge(x2) - 22;
  const lift = Math.max(14, Math.min(y1, y2) - 34 - Math.abs(x2 - x1) * 0.12);
  return `M${x1} ${y1} Q${(x1 + x2) / 2} ${lift} ${x2} ${y2}`;
}

const Backdrop = memo(function Backdrop({ width, count }: { width: number; count: number }) {
  const gid = useSvgId("spread-sky");
  let far = `M0 ${ridge(0)}`;
  for (let x = 10; x <= width; x += 10) far += ` L${x} ${ridge(x)}`;
  far += ` V${H} H0Z`;
  // 星の位置は幅から決める（描き直しても動かない）
  const stars = Array.from({ length: Math.round(width / 26) }, (_, i) => {
    const r = Math.sin(i * 12.9898) * 43758.5453;
    const f = r - Math.floor(r);
    return { x: (i * 26 + f * 20) % width, y: 10 + ((f * 997) % 1) * (H * 0.45), big: i % 4 === 0 };
  });
  return (
    <Svg width={width} height={H} style={{ position: "absolute", left: 0, top: 0 }}>
      <Defs>
        <LinearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <Stop offset={0} stopColor="#0b0820" />
          <Stop offset={0.55} stopColor="#1d1240" />
          <Stop offset={1} stopColor="#3b2270" />
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={width} height={H} fill={`url(#${gid})`} />
      {stars.map((s, i) => (
        <Circle key={i} cx={s.x} cy={s.y} r={s.big ? 1.5 : 0.9} fill="#fff" opacity={0.75} />
      ))}
      <Path d={far} fill="#2a1b4d" />
      {/* 消えている狼煙の台 */}
      {Array.from({ length: count }, (_, i) => {
        const x = xOf(i);
        const y = ridge(x) + 1;
        return <Path key={i} d={`M${x - 6} ${y}h12l-2 -4h-8z`} fill="#1a0c33" opacity={0.7} />;
      })}
      <Path d={`M0 ${H - 16} Q${width * 0.25} ${H - 26} ${width * 0.5} ${H - 18} T${width} ${H - 20} V${H} H0Z`} fill="#20153b" />
    </Svg>
  );
});

function Arc({ index, from, known, p, width }: { index: number; from: number; known: boolean; p: SharedValue<number>; width: number }) {
  const style = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, (p.value - index + 0.6) * 1.6)) }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0, top: 0 }, style]}>
      <Svg width={width} height={H}>
        <Path
          d={arcPath(from, index)}
          stroke="#f6efff"
          strokeWidth={known ? 2 : 1.5}
          strokeDasharray={known ? undefined : "2 6"}
          strokeLinecap="round"
          fill="none"
          opacity={known ? 0.6 : 0.4}
        />
      </Svg>
    </Animated.View>
  );
}

function Beacon({ node, index, p }: { node: SpreadNode; index: number; p: SharedValue<number> }) {
  const x = xOf(index);
  const y = ridge(x);
  const author = node.kind === "author";
  const lit = useAnimatedStyle(() => {
    const t = Math.max(0, Math.min(1, p.value - index));
    return { opacity: t, transform: [{ scale: 0.4 + t * 0.6 }] };
  });
  const face = useAnimatedStyle(() => ({ opacity: 0.35 + Math.max(0, Math.min(1, p.value - index)) * 0.65 }));
  const flame = author ? 1.35 : 1;
  return (
    <>
      <Animated.View
        pointerEvents="none"
        style={[{ position: "absolute", left: x - 10 * flame, top: y - 26 * flame, width: 20 * flame, height: 28 * flame }, lit]}
      >
        <Svg width={20 * flame} height={28 * flame} viewBox="-10 -27 20 28">
          <Circle cx={3} cy={-22} r={3.5} fill="#f6efff" opacity={0.45} />
          <Path d="M0 -14C6 -7 6 -2 0 1C-6 -2 -6 -7 0 -14Z" fill="#ff8a3d" />
          <Path d="M0 -7C3 -4 3 -1 0 1C-3 -1 -3 -4 0 -7Z" fill="#ffd166" />
        </Svg>
      </Animated.View>
      <Animated.View style={[{ position: "absolute", left: x - AVATAR / 2, top: y - 30 * flame - AVATAR }, face]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={author ? t("作者のプロフィール") : t("{n} 番目に継いだ人のプロフィール", { n: index })}
          hitSlop={6}
          onPress={() => router.push(`/user/${node.pubkey}`)}
        >
          <Avatar pubkey={node.pubkey} size={AVATAR} border={author ? "accent" : "line"} />
        </Pressable>
      </Animated.View>
    </>
  );
}

type Props = {
  nodes: SpreadNode[];
  /** 画面の幅（絵が短いときもこの幅までは空を描く） */
  minWidth: number;
  /** 変えると最初から灯し直す */
  replay: number;
};

export function SpreadSky({ nodes, minWidth, replay }: Props) {
  const reduced = useReducedMotion();
  const drawn = useMemo(() => nodes.slice(0, MAX_DRAWN), [nodes]);
  const n = drawn.length;
  const width = Math.max(minWidth, PAD * 2 + Math.max(0, n - 1) * STEP);
  const p = useSharedValue(reduced ? n : 0);
  const lastReplay = useRef(replay);

  // 1 つ灯すのに 0.42 秒。人が多いときは全体で 7 秒ほどに収める。届いた分が増えたら続きから、
  // 「もう一度」を押したら最初から灯す
  useEffect(() => {
    if (reduced) {
      p.value = n;
      return;
    }
    if (lastReplay.current !== replay) {
      lastReplay.current = replay;
      p.value = 0;
    }
    const step = Math.min(420, 7000 / Math.max(1, n));
    const left = Math.max(0, n - p.value);
    p.value = withTiming(n, { duration: left * step, easing: Easing.linear });
  }, [n, reduced, p, replay]);

  return (
    <ScrollView scrollsToTop={false} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
      <View style={{ width, height: H }} accessibilityLabel={t("作者から {n} 人に伝わったのろしの絵", { n: n - 1 })}>
        <Backdrop width={width} count={n} />
        {drawn.map((node, i) =>
          node.parent === null ? null : (
            <Arc key={`a${i}`} index={i} from={node.parent} known={node.known} p={p} width={width} />
          ),
        )}
        {drawn.map((node, i) => (
          <Beacon key={node.pubkey} node={node} index={i} p={p} />
        ))}
      </View>
    </ScrollView>
  );
}
