// 広場の 1 人：ドット絵の人（髪型・髪の色・肌・服は公開鍵から決まる。服はその人の色）・足・名札（プロフィールの小さなアイコンつき）と、頭の上の吹き出し。
// 自分の分（いる場所・向き・歩いているか・吹き出しを出すか・演出）だけを usePlaza から読むので、ほかの人が歩いても描き直さない
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { memo, useMemo } from "react";
import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { Avatar } from "@/components/Avatar";
import { Txt } from "@/components/Txt";
import { useNow } from "@/lib/clock";
import { displayName } from "@/lib/format";
import { isMediaUrl } from "@/lib/mediaUrl";
import { countRender } from "@/nostr/diagnostics";
import { useTheme } from "@/theme/ThemeProvider";
import { footLayers, lookOf, OUTLINE, SPRITE_H, SPRITE_W, spriteLayers, type Layer } from "./pixelArt";
import { bubbleText, staleness, type BubbleText } from "./plazaModel";
import { FloatUp, Hop, Steps, Walker } from "./PlazaMotion";
import type { PlazaOutfit } from "./plazaSeason";
import { usePlaza } from "./plazaStore";

/** ドット 1 つの大きさ（px） */
const DOT = 3;
/** 1 人の箱の幅と、足もと（x・y の指すところ）の位置 */
const BOX_W = 100;
const BODY_W = SPRITE_W * DOT;
const BODY_H = SPRITE_H * DOT;
const FOOT_Y = BODY_H + 2 * DOT + 2;

/** 吹き出しの地と字（ドット絵に合わせて、テーマにかかわらず白い地に濃い字） */
const PAPER = "#ffffff";
const INK = OUTLINE;

/** 自分の吹き出しの、送っているところ・送れなかったところ */
export type SelfSay = { text: string; status: "sending" | "sent" | "failed"; at: number };

type Props = {
  pubkey: string;
  /** その人のいちばん新しい投稿（吹き出しにする） */
  post?: NDKEvent;
  self?: boolean;
  /** 自分が送っている途中の言葉（自分のときだけ） */
  say?: SelfSay | null;
  /** 広場がほかの画面の下にあるあいだは、足踏み・息を止める */
  paused: boolean;
  onPress: (pubkey: string) => void;
  /** 服（自分は設定、ほかの人は公開鍵から。plazaSeason.ts） */
  outfit?: PlazaOutfit;
};

function Pixels({ layers, width, height, flip }: { layers: Layer[]; width: number; height: number; flip?: boolean }) {
  return (
    <Svg
      width={width * DOT}
      height={height * DOT}
      viewBox={`0 0 ${width} ${height}`}
      style={flip ? { transform: [{ scaleX: -1 }] } : undefined}
    >
      {layers.map((l) => (
        <Path key={l.color} d={l.d} fill={l.color} />
      ))}
    </Svg>
  );
}

/** 絵文字だけの短い投稿（吹き出しを、絵文字の丸い札にする） */
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s){1,12}$/u;
const isEmojiOnly = (text: string) => !!text && !/[0-9#*]/.test(text) && EMOJI_ONLY.test(text);

/** 丸い白い札に絵文字（リアクション・絵文字だけの投稿） */
function EmojiBadge({ glyph, size = 40 }: { glyph: string; size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: PAPER,
        borderWidth: 2,
        borderColor: INK,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Txt style={{ fontSize: size * 0.52, lineHeight: size * 0.68 }}>{glyph}</Txt>
    </View>
  );
}

/** 頭の上の吹き出し。押すと会話を開く（重なるときは小さな「…」） */
function Bubble({
  info,
  createdAt,
  say,
  shown,
  onPress,
  name,
  shift,
  color,
  listening,
}: {
  info: BubbleText | null;
  createdAt?: number;
  say?: SelfSay | null;
  shown: boolean;
  onPress: () => void;
  name: string;
  /** 横にずらす（話している 2 人の吹き出しが重ならないよう、相手と反対の側へ） */
  shift: number;
  /** 話の輪の色（輪で話している人の吹き出しの縁） */
  color?: string;
  /** 話の輪にいる（話す番でなければ何も出さず、話す番なら頭の上に小さな印だけ） */
  listening: boolean;
}) {
  const { colors } = useTheme();
  const now = useNow();
  const text = say ? say.text : info?.text;
  if (!text) return null;
  const age = say ? "fresh" : staleness(createdAt, now);
  const failed = say?.status === "failed";
  const sending = say?.status === "sending";
  const opacity = age === "old" ? 0.62 : age === "recent" ? 0.88 : 1;
  // 話の輪で話している人：頭の上に小さな「💬」の印だけ（言葉は輪の看板に出す。輪の中で吹き出しが重ならないように）
  if (listening && shown && !say) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}：${text}`}
        onPress={onPress}
        hitSlop={8}
        style={{ position: "absolute", bottom: FOOT_Y + 4, alignSelf: "center", opacity }}
      >
        <View style={{ height: 22, minWidth: 30, paddingHorizontal: 5, borderRadius: 11, backgroundColor: PAPER, borderWidth: 2, borderColor: color ?? INK, alignItems: "center", justifyContent: "center" }}>
          <Txt style={{ fontSize: 11, lineHeight: 14 }}>💬</Txt>
        </View>
      </Pressable>
    );
  }
  if (!shown && !say) {
    if (listening) return null;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} の投稿：${text}`}
        onPress={onPress}
        hitSlop={6}
        style={{ position: "absolute", bottom: FOOT_Y + 6, alignSelf: "center", opacity: age === "old" ? 0.6 : 0.9 }}
      >
        <View style={{ paddingHorizontal: 5, height: 14, borderRadius: 4, backgroundColor: PAPER, borderWidth: 2, borderColor: INK, justifyContent: "center" }}>
          <Txt className="text-[9px] font-bold" style={{ lineHeight: 10, color: INK }}>
            …
          </Txt>
        </View>
      </Pressable>
    );
  }
  const label = `${name}：${text}${sending ? "（送っています）" : failed ? "（送れませんでした）" : ""}`;
  // 絵文字だけの投稿は、丸い札（見本の 👋 のように）
  if (!say && !info?.image && isEmojiOnly(text)) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={{ position: "absolute", bottom: FOOT_Y + 4, alignSelf: "center", opacity, transform: [{ translateX: shift }] }}
      >
        <EmojiBadge glyph={text.trim()} size={44} />
      </Pressable>
    );
  }
  const border = failed ? colors.hot : (color ?? INK);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ position: "absolute", bottom: FOOT_Y + 2, alignSelf: "center", alignItems: "center", opacity, transform: [{ translateX: shift }] }}
    >
      <View
        style={{
          maxWidth: 160,
          minWidth: 40,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingVertical: 5,
          paddingHorizontal: 8,
          borderRadius: 6,
          backgroundColor: PAPER,
          borderWidth: 2,
          borderColor: border,
        }}
      >
        {info?.image && !say && isMediaUrl(info.image) ? (
          <Image source={info.image} style={{ width: 30, height: 30, borderRadius: 3 }} contentFit="cover" transition={0} accessible={false} />
        ) : null}
        <View style={{ flexShrink: 1 }}>
          <Txt className={age === "old" ? "text-[11px]" : "text-[11.5px]"} numberOfLines={2} style={{ lineHeight: 15, color: INK }}>
            {info?.reply && !say ? "↩ " : ""}
            {text}
          </Txt>
          {sending || failed ? (
            <Txt tone={failed ? "hot" : "sub"} className="text-[10px] font-bold">
              {failed ? "送れませんでした" : "送っています…"}
            </Txt>
          ) : null}
        </View>
      </View>
      {/* ドットのしっぽ（2 段の四角） */}
      <View style={{ width: 8, height: 4, marginTop: -2, backgroundColor: PAPER, borderLeftWidth: 2, borderRightWidth: 2, borderColor: border }} />
      <View style={{ width: 4, height: 4, backgroundColor: border }} />
    </Pressable>
  );
}

/** 演出（♥ リアクション・⚡ Zap・！ 話しかけた）：頭の上に丸い札がふわっと上がって消える */
function Effects({ pubkey }: { pubkey: string }) {
  const fx = usePlaza((s) => s.fx[pubkey]);
  // 跳ねる・うなずくは体の動きだけ（札は出さない）
  if (!fx || fx.kind === "hop" || fx.kind === "nod") return null;
  const glyph = fx.kind === "heart" ? (fx.label && fx.label !== "+" && [...fx.label].length <= 3 ? fx.label : "❤️") : fx.kind === "zap" ? "⚡" : "❗";
  return (
    <View testID={`plaza-fx-${fx.kind}`} pointerEvents="none" style={{ position: "absolute", bottom: FOOT_Y + 18, alignSelf: "center" }}>
      {fx.kind === "zap" ? (
        // 稲妻：まわりに黄色い輪が広がる
        <View style={{ position: "absolute", top: -8, left: -10, width: 64, height: 64, borderRadius: 32, borderWidth: 3, borderColor: "#ffd24a", opacity: 0.75 }} />
      ) : null}
      <FloatUp play={fx.id} rise={34}>
        <EmojiBadge glyph={glyph} size={fx.kind === "zap" ? 46 : 42} />
      </FloatUp>
    </View>
  );
}

export const Resident = memo(function Resident({ pubkey, post, self = false, say, paused, onPress, outfit = "normal" }: Props) {
  countRender("PlazaResident");
  const { colors } = useTheme();
  const body = usePlaza((s) => s.bodies[pubkey]);
  const shown = usePlaza((s) => !!s.shown[pubkey]);
  const hop = usePlaza((s) => (s.fx[pubkey]?.kind === "hop" || s.fx[pubkey]?.kind === "talk" || s.fx[pubkey]?.kind === "nod" ? s.fx[pubkey]!.id : 0));
  const nod = usePlaza((s) => s.fx[pubkey]?.kind === "nod");
  const groupColor = usePlaza((s) => s.circle[pubkey]?.color);
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const look = useMemo(() => lookOf(pubkey, outfit), [pubkey, outfit]);
  const sprite = useMemo(() => spriteLayers(look), [look]);
  const foot = useMemo(() => footLayers(look), [look]);
  const info = useMemo(
    () => (post ? bubbleText(post, (pk) => displayName(useUserProfilesStore.getState().profiles.get(pk), pk)) : null),
    [post],
  );
  if (!body) return null;
  const press = () => onPress(pubkey);
  // 話しているあいだ（話の輪・自分との会話）は、相手のほうへ少し体を傾ける
  const talking = body.mode !== "wander";

  return (
    <Walker x={body.x - BOX_W / 2} y={body.y - FOOT_Y} dur={body.dur} zIndex={Math.round(body.y) + (self ? 1 : 0)}>
      <View style={{ width: BOX_W, alignItems: "center" }}>
        <Bubble
          info={info}
          createdAt={post?.created_at}
          say={say}
          shown={shown || self}
          onPress={press}
          name={name}
          // 自分と話している 2 人の吹き出しは、相手と反対の側へずらす
          shift={body.mode === "held" || body.mode === "gather" ? -body.facing * 44 : 0}
          color={groupColor}
          listening={!!groupColor && body.mode === "group"}
        />
        <Effects pubkey={pubkey} />
        {/* 足もとの影（自分は輪を重ねる） */}
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: FOOT_Y - 7,
            width: self ? 46 : 36,
            height: self ? 14 : 10,
            borderRadius: 3,
            backgroundColor: "rgba(20,40,20,0.22)",
            borderWidth: self ? 2 : 0,
            borderColor: colors.accent,
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={self ? "自分（押すと広場で話す）" : `${name}（押すと近づいて話しかける）`}
          onPress={press}
          hitSlop={8}
          style={{ height: FOOT_Y + 2, width: BODY_W, justifyContent: "flex-end", alignItems: "center" }}
        >
          <Hop play={hop} small={nod}>
            <View style={{ transform: [{ rotate: talking ? `${body.facing * 4}deg` : "0deg" }] }}>
              <Steps
                walking={body.walking}
                paused={paused}
                feet={[<Pixels key="l" layers={foot} width={3} height={3} />, <Pixels key="r" layers={foot} width={3} height={3} />]}
              >
                <View testID={self ? `plaza-self-outfit-${outfit}` : undefined} style={{ width: BODY_W, height: BODY_H - DOT }}>
                  <Pixels layers={sprite} width={SPRITE_W} height={SPRITE_H} flip={body.facing < 0} />
                </View>
              </Steps>
            </View>
          </Hop>
        </Pressable>
        {/* 名札：プロフィールの小さなアイコン（だれかわかるように）と名前 */}
        <View
          pointerEvents="none"
          style={{
            marginTop: 2,
            maxWidth: BOX_W,
            flexDirection: "row",
            alignItems: "center",
            gap: 3,
            paddingLeft: 2,
            paddingRight: 5,
            paddingVertical: 1,
            borderRadius: 4,
            borderWidth: groupColor ? 2 : 1.5,
            borderColor: groupColor ?? INK,
            backgroundColor: self ? colors.accent : PAPER,
          }}
        >
          <Avatar pubkey={pubkey} size={13} />
          <Txt className="shrink text-[10px] font-bold" numberOfLines={1} style={{ lineHeight: 13, color: self ? "#ffffff" : INK }}>
            {self ? "あなた" : name}
          </Txt>
        </View>
      </View>
    </Walker>
  );
});
