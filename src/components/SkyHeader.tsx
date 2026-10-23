import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { useBlockTip, useBlockWatcher } from "@/lib/blocks";
import { twinkleStyle } from "@/lib/cssLoop";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { enqueueSkyShow } from "@/lib/skyShows";
import { useSvgId } from "@/lib/svgId";
import { useFollows } from "@nostr-dev-kit/react";
import { router } from "expo-router";

import { countRender } from "@/nostr/diagnostics";
import { useAccount, useCanSign } from "@/nostr/account";
import { useLiveStatuses, useStatus, type Status } from "@/nostr/status";
import { Avatar } from "./Avatar";
import { openStatusSheet } from "./statusSheet";
import { useTheme } from "@/theme/ThemeProvider";
import { Icon } from "./icons/Icon";
import { openRelayStatus } from "./relayStatus";
import { SkyShowLayer } from "./SkyShows";
import { Txt } from "./Txt";

/** 時刻ごとの空の色（上から下へ）と、奥・中ほどの丘の色 */
export type Sky = { name: string; stops: string[]; far: string; mid: string; stars: boolean; sun?: string };

const SKIES: Record<"morning" | "day" | "evening" | "night", Sky> = {
  morning: { name: "朝", stops: ["#6aaef5", "#a9d6ff", "#ffd9b0"], far: "#7d9fd0", mid: "#5d7fb8", stars: false, sun: "#fff3d1" },
  day: { name: "昼", stops: ["#3f8ff0", "#86c3ff", "#d6edff"], far: "#78acdc", mid: "#5490c8", stars: false, sun: "#fffbe6" },
  evening: { name: "夕方", stops: ["#3b1d6e", "#a2477f", "#ff9a5a", "#ffd08a"], far: "#7a3f7f", mid: "#4e2a68", stars: false, sun: "#fff1c9" },
  night: { name: "夜", stops: ["#0b0820", "#1d1240", "#2f1a5c", "#3b2270"], far: "#2a1b4d", mid: "#20153b", stars: true },
};

export function skyAt(date: Date): Sky {
  const h = date.getHours();
  if (h >= 5 && h < 9) return SKIES.morning;
  if (h >= 9 && h < 16) return SKIES.day;
  if (h >= 16 && h < 19) return SKIES.evening;
  return SKIES.night;
}

/** 星の位置（幅 390 のときの座標。広い画面ではくり返して並べる） */
const STARS = [
  [30, 18], [90, 10], [130, 30], [200, 14], [246, 6], [310, 22], [366, 12], [62, 38], [178, 34], [338, 40],
];
const STAR_TILE = 390;

/** 丘の上の狼煙：lit なら炎とけむり、消えていれば小さな台だけ */
function beacon(x: number, y: number, lit: boolean, key: number) {
  if (!lit) {
    return <Path key={key} d={`M${x - 5} ${y}h10l-2 -4h-6z`} fill="#1a0c33" opacity={0.55} />;
  }
  return (
    <G key={key}>
      <Circle cx={x + 3} cy={y - 19} r={4.5} fill="#f6efff" opacity={0.8} />
      <Circle cx={x - 2} cy={y - 30} r={6} fill="#f6efff" opacity={0.55} />
      <Circle cx={x + 4} cy={y - 43} r={8} fill="#f6efff" opacity={0.3} />
      <Path d={`M${x} ${y - 13}C${x + 6} ${y - 6} ${x + 6} ${y - 1} ${x} ${y + 1}C${x - 6} ${y - 1} ${x - 6} ${y - 6} ${x} ${y - 13}Z`} fill="#ff8a3d" />
      <Path d={`M${x} ${y - 6}C${x + 3} ${y - 3} ${x + 3} ${y} ${x} ${y + 1}C${x - 3} ${y} ${x - 3} ${y - 3} ${x} ${y - 6}Z`} fill="#ffd166" />
    </G>
  );
}

/**
 * 空・丘・狼煙の絵。幅に合わせて描き直す（横に引き伸ばさない）。panel は手前の丘の色（下の一覧の地に溶けこませる）
 */
export const Landscape = memo(function Landscape({
  sky,
  height,
  width: rawWidth,
  panel,
  lit,
  total,
}: {
  sky: Sky;
  height: number;
  width: number;
  panel: string;
  lit: number;
  total: number;
}) {
  const h = height;
  const gid = useSvgId("sky");
  const W = Math.max(1, Math.round(rawWidth || 390));
  const stars = sky.stars
    ? Array.from({ length: Math.ceil(W / STAR_TILE) }, (_, t) => STARS.map(([x, y]) => [x + t * STAR_TILE, y])).flat()
    : [];
  // 奥の丘の稜線（狼煙はこの上に置く）
  const ridge = (x: number) => h - 46 + Math.sin(x / 38) * 7 + Math.sin(x / 97) * 6;
  let far = `M0 ${ridge(0)}`;
  for (let x = 10; x < W; x += 10) far += ` L${x} ${ridge(x)}`;
  far += ` L${W} ${ridge(W)}`;
  far += ` V${h} H0Z`;
  const n = Math.max(1, Math.min(total, 6));
  const beacons = Array.from({ length: n }, (_, i) => {
    const x = Math.round(((i + 0.5) * W) / n);
    return beacon(x, Math.round(ridge(x)) + 1, i < lit, i);
  });
  return (
    <Svg width={W} height={h} viewBox={`0 0 ${W} ${h}`} style={{ position: "absolute", top: 0, left: 0 }}>
      <Defs>
        <LinearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          {sky.stops.map((c, i) => (
            <Stop key={c} offset={i / (sky.stops.length - 1)} stopColor={c} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={W} height={h} fill={`url(#${gid})`} />
      {stars.map(([x, y], i) => (
        <Circle key={i} cx={x} cy={y + h * 0.25} r={i % 3 ? 1 : 1.6} fill="#fff" opacity={0.8} />
      ))}
      {sky.stars ? <Circle cx={W * 0.55} cy={h * 0.42} r={9} fill="#fff6d6" opacity={0.9} /> : null}
      {sky.sun ? <Circle cx={W * 0.55} cy={h - 44} r={18} fill={sky.sun} opacity={0.95} /> : null}
      <Path d={far} fill={sky.far} />
      {beacons}
      <Path d={`M0 ${h - 22} Q${W * 0.25} ${h - 34} ${W * 0.5} ${h - 24} T${W} ${h - 26} V${h} H0Z`} fill={sky.mid} />
      <Path d={`M0 ${h - 8} Q${W * 0.3} ${h - 18} ${W * 0.6} ${h - 10} T${W} ${h - 12} V${h} H0Z`} fill={panel} />
    </Svg>
  );
});

type Props = {
  /** 一覧を読み進めているあいだは、空を細い帯に縮める */
  compact?: boolean;
  /** つながっているリレーの数（灯っている狼煙） */
  lit: number;
  /** 使っているリレーの数（丘の上の台の数） */
  total: number;
  right?: ReactNode;
};

/** 丘の上に灯る、フォローの人の合図（アイコンと、小さな札） */
function StatusBeacons({ statuses: all, width, top, me }: { statuses: Status[]; width: number; top: number; me: string | null }) {
  // 狭い画面では 3 つまで（札が小さくなりすぎて読めない・押しにくいため）
  const statuses = width < 400 ? all.slice(0, 3) : all;
  const slot = width / statuses.length;
  return (
    <>
      {statuses.map((s, i) => (
        <Pressable
          key={s.pubkey}
          accessibilityRole="button"
          accessibilityLabel={`合図：${s.text}`}
          hitSlop={8}
          onPress={() => (s.pubkey === me ? openStatusSheet(me) : router.push(`/user/${s.pubkey}`))}
          style={{ position: "absolute", left: i * slot + 8, top, width: slot - 16, alignItems: "center", gap: 3 }}
        >
          <View style={{ borderRadius: 999, boxShadow: "0 0 0 3px rgba(255,170,90,0.35), 0 0 14px rgba(255,160,80,0.85)" }}>
            <Avatar pubkey={s.pubkey} size={26} border="accent" />
          </View>
          <View className="rounded-full px-[7px] py-[1px]" style={{ backgroundColor: "rgba(30,15,50,0.55)", maxWidth: slot - 16 }}>
            <Txt className="text-[10.5px] font-bold" style={{ color: "#fff" }} numberOfLines={1}>
              {s.text}
            </Txt>
          </View>
        </Pressable>
      ))}
    </>
  );
}

const starStyle = (x: number, y: number) =>
  ({ position: "absolute", left: x - 2, top: y - 2, width: 4, height: 4, borderRadius: 2, backgroundColor: "#fffbe6", boxShadow: "0 0 6px #fffbe6" }) as const;

/** またたく星（夜だけ）。いくつかの星が、間をずらしてゆっくり明るくなったり暗くなったりする */
function TwinkleNative({ x, y, delay }: { x: number; y: number; delay: number }) {
  const o = useSharedValue(0.15);
  useEffect(() => {
    o.value = withDelay(delay, withRepeat(withSequence(withTiming(1, { duration: 1100 }), withTiming(0.15, { duration: 1300 })), -1));
  }, [o, delay]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View pointerEvents="none" style={[starStyle(x, y), style]} />;
}

/**
 * Web 版：ブラウザの CSS アニメーションでまたたかせる（画面の合成の側だけで動き、JavaScript を使わない）。
 * Reanimated だと星 1 つごとに毎フレーム JavaScript が動き、夜のあいだずっと CPU の 2 割近くを使っていた
 */
function TwinkleWeb({ x, y, delay }: { x: number; y: number; delay: number }) {
  return <View pointerEvents="none" style={[starStyle(x, y), ...twinkleStyle(delay)]} />;
}

const Twinkle = Platform.OS === "web" ? TwinkleWeb : TwinkleNative;

const TWINKLES = [
  [52, 22, 0],
  [158, 8, 700],
  [284, 30, 1500],
  [352, 16, 2300],
];

function Twinkles({ width, top }: { width: number; top: number }) {
  return (
    <>
      {TWINKLES.flatMap(([x, y, delay]) =>
        Array.from({ length: Math.ceil(width / STAR_TILE) }, (_, t) => (
          <Twinkle key={`${t}:${x}`} x={x + t * STAR_TILE} y={y + top} delay={delay + t * 400} />
        )),
      ).filter((_, i) => i < 12)}
    </>
  );
}

/** 空を長押ししたときの試し上げ：花火（既定の Zap の金額の 100 倍）と流れ星 */
function demoShows() {
  const id = Date.now();
  const { zapAmount } = usePrefs.getState();
  enqueueSkyShow({ id: `demo-zap:${id}`, kind: "firework", sats: zapAmount * 100, from: useAccount.getState().pubkey ?? undefined });
  enqueueSkyShow({ id: `demo-block:${id}`, kind: "meteor", height: useBlockTip.getState().height ?? 0 });
  feedback.tap();
}

/**
 * ホームの上の空。時刻で色が変わり（朝・昼・夕方・夜）、つながっているリレーの数だけ丘の上で狼煙が上がる。
 * Zap を受け取ると花火、新しいブロックが掘られると流れ星（SkyShows）。長押しで試しに上げられる
 */
export function SkyHeader({ lit, total, right, compact = false }: Props) {
  countRender("SkyHeader");
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const now = useNow();
  const sky = useMemo(() => skyAt(new Date(now * 1000)), [now]);
  // 空の合図（フォローの人と自分）。上げている人がいれば、空を少し高くして丘の上に並べる
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const follows = useFollows();
  const watched = useMemo(() => new Set([...(me ? [me] : []), ...follows]), [me, follows]);
  const statuses = useLiveStatuses(watched, 4);
  const mine = useStatus(me ?? undefined);
  const height = insets.top + (statuses.length > 0 ? 136 : 104);
  const [width, setWidth] = useState(0);
  const block = useBlockTip((s) => s.height);
  useBlockWatcher();
  const reduced = useReducedMotion();
  // 縮めたときは見出しの行だけを残す（下の丘は隠れる）
  const shown = useSharedValue(height);
  useEffect(() => {
    const target = compact ? insets.top + 46 : height;
    shown.value = reduced ? target : withTiming(target, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [compact, height, insets.top, reduced, shown]);
  const frame = useAnimatedStyle(() => ({ height: shown.value }));

  return (
    <Animated.View
      style={[{ overflow: "hidden" }, frame]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessibilityLabel={`${sky.name}の空。${total} 個のリレーのうち ${lit} 個につながっています${block ? `。ブロック高 ${block}` : ""}`}
    >
      <Landscape sky={sky} height={height} width={width} panel={colors.panel} lit={lit} total={total} />
      <Pressable
        accessible={false}
        onLongPress={demoShows}
        delayLongPress={600}
        style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}
      />
      {sky.stars && !reduced && width > 0 ? <Twinkles width={width} top={height * 0.25} /> : null}
      <SkyShowLayer width={width} height={height} ceiling={insets.top} top={insets.top + 44} day={!sky.stars && sky.name !== "夕方"} paused={compact} />
      <View className="flex-row items-center justify-between px-[16px]" style={{ marginTop: insets.top + 6 }}>
        <Txt round className="text-[24px]" style={{ color: "#fff", textShadowColor: "rgba(0,0,0,0.25)", textShadowRadius: 8, textShadowOffset: { width: 0, height: 2 } }}>
          Noroshi
        </Txt>
        <View className="flex-row items-center gap-[8px]">
          {me && canSign ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={mine ? `いまの合図：${mine.text}。押すと変える` : "空に合図を上げる"}
              hitSlop={8}
              onPress={() => openStatusSheet(me)}
              className="h-[28px] max-w-[130px] flex-row items-center gap-[4px] rounded-full px-[10px]"
              style={{ backgroundColor: mine ? "rgba(255,138,61,0.85)" : "rgba(0,0,0,0.25)" }}
            >
              {mine ? null : <Icon name="smile" size={13} tone="panel" />}
              <Txt className="text-[12px] font-bold" style={{ color: "#fff" }} numberOfLines={1}>
                {mine ? mine.text : "合図"}
              </Txt>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`リレー ${total} 個中 ${lit} 個につながっています。押すとリレーごとの状態`}
            hitSlop={8}
            onPress={openRelayStatus}
            className="h-[28px] flex-row items-center gap-[4px] rounded-full px-[10px]"
            style={{ backgroundColor: "rgba(0,0,0,0.25)" }}
          >
            <Icon name="flame" size={13} tone="accent" />
            <Txt className="text-[12px] font-bold" style={{ color: "#fff" }}>
              {lit}/{total} リレー
            </Txt>
          </Pressable>
          {right}
        </View>
      </View>
      {statuses.length > 0 && width > 0 && !compact ? <StatusBeacons statuses={statuses} width={width} top={height - 72} me={me} /> : null}
    </Animated.View>
  );
}
