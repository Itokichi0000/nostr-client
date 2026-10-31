// プロフィールの「絵馬とだるま」（nostr/wishes.ts）。絵馬は願いごと 1 つ、だるまは目標 1 つ（書いたら片目、かなったら両目）。
// 自分のプロフィールでまだ何もなければ、書く入り口だけを出す
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import Svg, { Circle, Ellipse, Path } from "react-native-svg";

import { useAccount } from "@/nostr/account";
import { useWishes, type Daruma, type Ema } from "@/nostr/wishes";
import { Txt } from "../Txt";
import { CardBox } from "./CardParts";

const SUMI = "#2b2118";
const DARUMA_RED = "#d9342b";

/** 絵馬（家の形の板に、赤いひもと、願いごと） */
export function EmaPlaque({ ema, width = 150 }: { ema: Ema | null; width?: number }) {
  const h = width * 0.8;
  return (
    <View accessibilityLabel={ema ? `絵馬：${ema.wish}` : "絵馬（まだ書いていません）"} style={{ width, height: h }}>
      <Svg width={width} height={h} viewBox="0 0 150 120" style={{ position: "absolute" }}>
        <Path d="M4 34 L75 4 L146 34 L146 116 L4 116 Z" fill="#e9c993" stroke="#b98a4e" strokeWidth={3} strokeLinejoin="round" />
        <Path d="M12 38 L75 12 L138 38" fill="none" stroke="#c99f62" strokeWidth={1.4} />
        {/* ひもを通す穴と赤いひも */}
        <Circle cx={75} cy={24} r={4} fill="#8a5a2b" />
        <Path d="M75 24 Q66 6 58 0 M75 24 Q84 6 92 0" stroke="#d9342b" strokeWidth={2.2} fill="none" strokeLinecap="round" />
        {/* すみの小さな梅 */}
        <Circle cx={128} cy={104} r={5} fill="#e86a8a" opacity={0.75} />
        <Circle cx={121} cy={108} r={3.5} fill="#e86a8a" opacity={0.6} />
      </Svg>
      <View style={{ position: "absolute", left: width * 0.1, right: width * 0.1, top: h * 0.36, bottom: h * 0.08, alignItems: "center", justifyContent: "center" }}>
        <Txt numberOfLines={4} className="text-center" style={{ color: ema ? SUMI : "#9a7a52", fontSize: 12.5, lineHeight: 17 }}>
          {ema ? ema.wish : "願いごと"}
        </Txt>
      </View>
    </View>
  );
}

/** だるま（目なし・片目・両目） */
export function DarumaArt({ eyes, size = 86 }: { eyes: 0 | 1 | 2; size?: number }) {
  return (
    <View accessibilityLabel={eyes === 2 ? "両目のだるま" : eyes === 1 ? "片目のだるま" : "目のないだるま"} style={{ width: size, height: size * 1.05 }}>
      <Svg width={size} height={size * 1.05} viewBox="0 0 100 105">
        <Ellipse cx={50} cy={58} rx={44} ry={45} fill={DARUMA_RED} />
        <Ellipse cx={50} cy={96} rx={30} ry={6} fill="#b8231c" opacity={0.6} />
        {/* 顔の白いところ */}
        <Ellipse cx={50} cy={46} rx={27} ry={22} fill="#fff7ec" />
        {/* まゆ（鶴）とひげ（亀） */}
        <Path d="M30 34 Q38 26 46 33" stroke={SUMI} strokeWidth={3} fill="none" strokeLinecap="round" />
        <Path d="M54 33 Q62 26 70 34" stroke={SUMI} strokeWidth={3} fill="none" strokeLinecap="round" />
        <Path d="M36 58 Q43 64 50 60 Q57 64 64 58" stroke={SUMI} strokeWidth={2.4} fill="none" strokeLinecap="round" />
        {/* 目：見る人から右（だるまの左目）を先に入れる */}
        <Circle cx={39} cy={45} r={7} fill="#fff" stroke={SUMI} strokeWidth={1.6} />
        <Circle cx={61} cy={45} r={7} fill="#fff" stroke={SUMI} strokeWidth={1.6} />
        {eyes >= 1 ? <Circle cx={61} cy={45} r={4.6} fill={SUMI} /> : null}
        {eyes >= 2 ? <Circle cx={39} cy={45} r={4.6} fill={SUMI} /> : null}
        {/* おなかの金の字のかわりの模様 */}
        <Path d="M38 80 Q50 72 62 80" stroke="#f2c94c" strokeWidth={3} fill="none" strokeLinecap="round" />
      </Svg>
    </View>
  );
}

export const darumaEyes = (d: Daruma | null): 0 | 1 | 2 => (!d ? 0 : d.done ? 2 : 1);

/** プロフィールの名刺の下のカード（ProfileView に 1 行） */
export function ProfileWishes({ pubkey }: { pubkey: string }) {
  const me = useAccount((s) => s.pubkey);
  const isMe = pubkey === me;
  const { ema, daruma } = useWishes(pubkey);
  if (!ema && !daruma && !isMe) return null;
  const edit = isMe ? (
    <Pressable accessibilityRole="button" accessibilityLabel="絵馬とだるまを書く" hitSlop={8} onPress={() => router.push("/wishes")}>
      <Txt tone="accent" className="text-[12px] font-bold">
        {ema || daruma ? "書き直す" : "書く"}
      </Txt>
    </Pressable>
  ) : null;
  if (!ema && !daruma)
    return (
      <CardBox title="絵馬とだるま" icon="target" iconColor={DARUMA_RED} right={edit}>
        <Txt tone="sub" className="text-[12.5px] leading-[19px]">
          願いごとを絵馬に、目標をだるまに書いて、プロフィールに飾れます
        </Txt>
      </CardBox>
    );
  return (
    <CardBox title="絵馬とだるま" icon="target" iconColor={DARUMA_RED} right={edit}>
      <View className="flex-row flex-wrap items-start justify-center gap-[14px]">
        {ema ? <EmaPlaque ema={ema} /> : null}
        {daruma ? (
          <View className="items-center gap-[4px]" style={{ maxWidth: 150 }}>
            <DarumaArt eyes={darumaEyes(daruma)} />
            <Txt className="text-center text-[12.5px] leading-[17px]" numberOfLines={3}>
              {daruma.goal}
            </Txt>
            <Txt tone={daruma.done ? "accent" : "sub"} className="text-[11px] font-bold">
              {daruma.done ? "かないました（両目）" : "願かけ中（片目）"}
            </Txt>
          </View>
        ) : null}
      </View>
    </CardBox>
  );
}
