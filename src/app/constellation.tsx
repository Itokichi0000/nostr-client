import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, { FadeIn, useReducedMotion } from "react-native-reanimated";
import Svg, { Circle, Defs, Line, RadialGradient, Rect, Stop } from "react-native-svg";

import { Avatar } from "@/components/Avatar";
import { RowPress } from "@/components/motion";
import { DashedLine } from "@/components/DashedLine";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Loading } from "@/components/Cursor";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useSvgId } from "@/lib/svgId";
import { useAccount } from "@/nostr/account";
import { useConstellation, type Star } from "@/nostr/constellation";
import { t } from "@/i18n";

/** 名前を出す星の数（明るい順） */
const LABELED = 8;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

type Placed = Star & { x: number; y: number; size: number; glow: number };

/** 明るい星ほど自分の近くに。角度は黄金角でずらして、重ならないように散らす */
function place(stars: Star[], width: number, height: number): Placed[] {
  const cx = width / 2;
  const cy = height / 2;
  const rMax = Math.min(width, height) / 2 - 28;
  const rMin = 62;
  const top = stars[0]?.score || 1;
  return stars.map((s, i) => {
    const t = Math.sqrt((i + 0.6) / stars.length);
    const r = rMin + (rMax - rMin) * t;
    const a = i * GOLDEN - Math.PI / 2;
    const norm = s.score / top;
    return {
      ...s,
      x: cx + Math.cos(a) * r,
      // 横長に見せないよう、縦は少しつぶす
      y: cy + Math.sin(a) * r * (height < width ? 1 : 0.92),
      size: Math.round(20 + 18 * norm),
      glow: 0.25 + 0.75 * norm,
    };
  });
}

/** 星座の線：それぞれの星を、それより明るい星のうちいちばん近いものと結ぶ（明るい 3 つは自分と） */
function links(placed: Placed[], cx: number, cy: number) {
  return placed.map((s, i) => {
    if (i < 3) return { x1: cx, y1: cy, x2: s.x, y2: s.y, o: 0.55 };
    let best = placed[0];
    let d = Infinity;
    for (let j = 0; j < i; j++) {
      const dd = (placed[j].x - s.x) ** 2 + (placed[j].y - s.y) ** 2;
      if (dd < d) {
        d = dd;
        best = placed[j];
      }
    }
    return { x1: best.x, y1: best.y, x2: s.x, y2: s.y, o: 0.18 + 0.3 * s.glow };
  });
}

const Sky = memo(function Sky({ width, height, placed }: { width: number; height: number; placed: Placed[] }) {
  const bg = useSvgId("constellation-bg");
  const glow = useSvgId("constellation-glow");
  const cx = width / 2;
  const cy = height / 2;
  // 背景の小さな星（幅から決めるので、描き直しても動かない）
  const dust = Array.from({ length: Math.round((width * height) / 2600) }, (_, i) => {
    const r = Math.sin(i * 12.9898 + 4.1) * 43758.5453;
    const f = r - Math.floor(r);
    const g = (f * 7919) % 1;
    return { x: f * width, y: g * height, r: i % 7 === 0 ? 1.4 : 0.8, o: 0.35 + ((f * 31) % 1) * 0.5 };
  });
  return (
    <Svg width={width} height={height} style={{ position: "absolute", left: 0, top: 0 }}>
      <Defs>
        <RadialGradient id={bg} cx="50%" cy="50%" r="70%">
          <Stop offset={0} stopColor="#3b2270" />
          <Stop offset={0.55} stopColor="#1d1240" />
          <Stop offset={1} stopColor="#0b0820" />
        </RadialGradient>
        <RadialGradient id={glow} cx="50%" cy="50%" r="50%">
          <Stop offset={0} stopColor="#ffb36b" stopOpacity={0.9} />
          <Stop offset={1} stopColor="#ff8a3d" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x={0} y={0} width={width} height={height} fill={`url(#${bg})`} />
      {dust.map((s, i) => (
        <Circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity={s.o} />
      ))}
      {links(placed, cx, cy).map((l, i) => (
        <Line key={i} {...l} stroke="#ffd9b0" strokeOpacity={l.o} strokeWidth={1} strokeDasharray="3 4" />
      ))}
      {placed.map((s) => (
        <Circle key={s.pubkey} cx={s.x} cy={s.y} r={s.size * 0.95} fill={`url(#${glow})`} opacity={s.glow} />
      ))}
      <Circle cx={cx} cy={cy} r={46} fill={`url(#${glow})`} />
    </Svg>
  );
});

/** 空の上の星（アイコン）。名前を読み上げに入れる */
function StarDot({ star, rank, labeled }: { star: Placed; rank: number; labeled: boolean }) {
  const profile = useProfileValue(star.pubkey);
  const name = displayName(profile, star.pubkey);
  return (
    <>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={t("{name}、{rank} 番目に明るい星。あなたから {given}、あなたへ {received}", { name, rank, given: star.given, received: star.received })}
        onPress={() => router.push(`/user/${star.pubkey}`)}
        hitSlop={6}
        style={{ borderRadius: star.size / 2, boxShadow: `0 0 ${Math.round(8 + 10 * star.glow)}px rgba(255,170,90,${star.glow.toFixed(2)})` }}
      >
        <Avatar pubkey={star.pubkey} size={star.size} border={rank <= 3 ? "accent" : "line"} />
      </Pressable>
      {labeled ? (
        <View className="mt-[3px] rounded-full px-[7px] py-[1px]" style={{ backgroundColor: "rgba(20,10,45,0.6)" }}>
          <Txt className="text-[10.5px] font-bold" style={{ color: "#ffe7cc" }} numberOfLines={1}>
            {name}
          </Txt>
        </View>
      ) : null}
    </>
  );
}

function StarRow({ star, rank }: { star: Star; rank: number }) {
  const profile = useProfileValue(star.pubkey);
  return (
    <RowPress
      accessibilityRole="link"
      accessibilityLabel={t("{rank} 位：{name}。あなたから {given}、あなたへ {received}", { rank, name: displayName(profile, star.pubkey), given: star.given, received: star.received })}
      onPress={() => router.push(`/user/${star.pubkey}`)}
      className="flex-row items-center gap-[12px] px-[16px] py-[10px]"
    >
      <Txt round tone={rank <= 3 ? "accent" : "sub"} className="w-[22px] text-center text-[14px] font-extrabold">
        {rank}
      </Txt>
      <Avatar pubkey={star.pubkey} size={36} />
      <View className="flex-1">
        <Txt className="text-[14.5px] font-bold" numberOfLines={1}>
          {displayName(profile, star.pubkey)}
        </Txt>
        <Txt tone="sub" className="text-[12px]">
          {t("あなたから {given} · あなたへ {received}", { given: star.given, received: star.received })}
        </Txt>
      </View>
    </RowPress>
  );
}

/** 星座：よく反応しあう人ほど、自分の近くで明るく光る */
export default function ConstellationScreen() {
  const me = useAccount((s) => s.pubkey);
  const { stars, loading } = useConstellation(me);
  const [width, setWidth] = useState(0);
  const height = Math.round(Math.min(Math.max(width * 1.05, 340), 560));
  const placed = useMemo(() => (width > 0 ? place(stars, width, height) : []), [stars, width, height]);
  // 「視差効果を減らす」がオンなら、星を順に浮かび上がらせずにそのまま出す
  const reduced = useReducedMotion();

  return (
    <ScreenFrame>
      <Window title={t("星座")} onClose={goBack}>
        <ScrollView>
          <View onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))} style={{ height: width > 0 ? height : 360 }}>
            {width > 0 ? (
              <>
                <Sky width={width} height={height} placed={placed} />
                {placed.map((s, i) => (
                  <Animated.View
                    key={s.pubkey}
                    entering={reduced ? undefined : FadeIn.delay(120 + i * 45).duration(380)}
                    style={{ position: "absolute", left: s.x - 50, top: s.y - s.size / 2, width: 100, alignItems: "center" }}
                  >
                    <StarDot star={s} rank={i + 1} labeled={i < LABELED} />
                  </Animated.View>
                ))}
                {me ? (
                  <View
                    pointerEvents="none"
                    style={{ position: "absolute", left: width / 2 - 50, top: height / 2 - 26, width: 100, alignItems: "center" }}
                  >
                    <View style={{ borderRadius: 26, boxShadow: "0 0 24px rgba(255,150,70,0.9)" }}>
                      <Avatar pubkey={me} size={52} border="accent" />
                    </View>
                    {/* まわりの星と同じ札で、真ん中が自分だとわかるように */}
                    <View className="mt-[3px] rounded-full px-[7px] py-[1px]" style={{ backgroundColor: "rgba(20,10,45,0.6)" }}>
                      <Txt className="text-[10.5px] font-bold" style={{ color: "#ffe7cc" }} numberOfLines={1}>
                        {t("あなた")}
                      </Txt>
                    </View>
                  </View>
                ) : null}
                {loading || stars.length === 0 ? (
                  <View className="absolute bottom-[14px] left-0 right-0 items-center">
                    {loading ? (
                      <Loading />
                    ) : (
                      <Txt className="text-[12px]" style={{ color: "#ffe7cc" }}>
                        {t("まだ星がありません")}
                      </Txt>
                    )}
                  </View>
                ) : null}
              </>
            ) : null}
          </View>
          <View className="px-[16px] py-[12px]">
            <Txt tone="sub" className="text-[12px] leading-[18px]">
              {t("あなたが送ったいいね・リポスト・返信と、あなたに届いた反応から描いています。よく反応しあう人ほど、あなたの近くで明るく光ります（この端末の中だけで数えています）。")}
            </Txt>
          </View>
          <DashedLine />
          {!loading && stars.length === 0 ? (
            <EmptyState title={t("夜空はまだ静かです")} body={t("いいねや返信を送りあうと、星が灯っていきます")} />
          ) : (
            stars.slice(0, 12).map((s, i) => <StarRow key={s.pubkey} star={s} rank={i + 1} />)
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
