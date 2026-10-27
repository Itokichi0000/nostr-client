// 広場の 1 人：頭（プロフィールの画像、なければ公開鍵の色の顔）・体・足・名札と、頭の上の吹き出し。
// 自分の分（いる場所・向き・歩いているか・吹き出しを出すか・演出）だけを usePlaza から読むので、ほかの人が歩いても描き直さない
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { memo, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { Txt } from "@/components/Txt";
import { useNow } from "@/lib/clock";
import { displayName } from "@/lib/format";
import { isMediaUrl } from "@/lib/mediaUrl";
import { countRender } from "@/nostr/diagnostics";
import { personColor } from "@/theme/postLook";
import { withAlpha } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { bubbleText, staleness, type BubbleText } from "./plazaModel";
import { FloatUp, Hop, Steps, Walker } from "./PlazaMotion";
import { usePlaza } from "./plazaStore";

/** 1 人の箱の幅と、足もとから頭のてっぺんまでの高さ */
const BOX_W = 96;
const HEAD = 36;
const BODY_H = 19;
const FIGURE_H = HEAD + BODY_H + 6;
/** 箱の中の、足もと（x・y の指すところ）の位置 */
const FOOT_Y = FIGURE_H + 4;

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
};

/** 頭：プロフィールの画像。なければ、その人の色の顔（目と頬）。目は向いている方を見る */
function Head({ pubkey, facing, self }: { pubkey: string; facing: 1 | -1; self: boolean }) {
  const { colors } = useTheme();
  const profile = useProfileValue(pubkey);
  const picture = typeof profile?.picture === "string" && isMediaUrl(profile.picture) ? profile.picture : undefined;
  const [failed, setFailed] = useState<string | null>(null);
  const color = personColor(pubkey);
  const ring = self ? 3 : 2.5;
  const inner = HEAD - ring * 2;
  return (
    <View
      style={{
        width: HEAD,
        height: HEAD,
        borderRadius: HEAD / 2,
        borderWidth: ring,
        borderColor: self ? colors.accent : "#ffffff",
        backgroundColor: color,
        overflow: "hidden",
        transform: [{ translateX: facing * 1.5 }, { rotate: `${facing * 3}deg` }],
      }}
    >
      {picture && failed !== picture ? (
        <Image
          source={picture}
          style={{ width: inner, height: inner }}
          contentFit="cover"
          transition={0}
          recyclingKey={picture}
          onError={() => setFailed(picture)}
          accessible={false}
        />
      ) : (
        <View style={{ width: inner, height: inner, alignItems: "center", justifyContent: "center" }}>
          <View style={{ flexDirection: "row", gap: 7, transform: [{ translateX: facing * 2 }], marginTop: 2 }}>
            <View style={{ width: 4.5, height: 6, borderRadius: 3, backgroundColor: "#2f2a3b" }} />
            <View style={{ width: 4.5, height: 6, borderRadius: 3, backgroundColor: "#2f2a3b" }} />
          </View>
          <View style={{ flexDirection: "row", gap: 13, marginTop: 1, transform: [{ translateX: facing * 2 }] }}>
            <View style={{ width: 5, height: 3, borderRadius: 2, backgroundColor: "#ff8fab", opacity: 0.85 }} />
            <View style={{ width: 5, height: 3, borderRadius: 2, backgroundColor: "#ff8fab", opacity: 0.85 }} />
          </View>
        </View>
      )}
    </View>
  );
}

/** 体（その人の色の服）と、両手。話しているときは、相手の側の手を上げる */
function Torso({ pubkey, facing, waving }: { pubkey: string; facing: 1 | -1; waving: boolean }) {
  const color = personColor(pubkey);
  const hand = (side: 1 | -1) => (
    <View
      style={{
        position: "absolute",
        top: 4,
        [side === 1 ? "right" : "left"]: -4,
        width: 9,
        height: 9,
        borderRadius: 5,
        backgroundColor: color,
        borderWidth: 1.5,
        borderColor: "rgba(0,0,0,0.12)",
        transform: [{ translateY: waving && side === facing ? -7 : 0 }],
      }}
    />
  );
  return (
    <View style={{ width: 30, height: BODY_H, marginTop: -3 }}>
      <View
        style={{
          width: 30,
          height: BODY_H,
          backgroundColor: color,
          borderTopLeftRadius: 14,
          borderTopRightRadius: 14,
          borderBottomLeftRadius: 8,
          borderBottomRightRadius: 8,
          borderWidth: 1.5,
          borderColor: "rgba(0,0,0,0.12)",
        }}
      >
        {/* 襟（白い小さな三角の代わりに丸） */}
        <View style={{ alignSelf: "center", marginTop: 1, width: 10, height: 5, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.75)" }} />
      </View>
      {hand(-1)}
      {hand(1)}
    </View>
  );
}

const FOOT = { width: 10, height: 6, borderRadius: 4, backgroundColor: "#3d3550" } as const;

/** 頭の上の吹き出し。押すと会話を開く（重なるときは小さな「…」） */
function Bubble({
  info,
  createdAt,
  say,
  shown,
  onPress,
  name,
  shift,
}: {
  info: BubbleText | null;
  createdAt?: number;
  say?: SelfSay | null;
  shown: boolean;
  onPress: () => void;
  name: string;
  /** 横にずらす（話している 2 人の吹き出しが重ならないよう、相手と反対の側へ） */
  shift: number;
}) {
  const { colors } = useTheme();
  const now = useNow();
  const text = say ? say.text : info?.text;
  if (!text) return null;
  const age = say ? "fresh" : staleness(createdAt, now);
  const failed = say?.status === "failed";
  const sending = say?.status === "sending";
  if (!shown && !say) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} の投稿：${text}`}
        onPress={onPress}
        hitSlop={6}
        style={{ position: "absolute", bottom: FOOT_Y + 4, alignSelf: "center", opacity: age === "old" ? 0.6 : 0.9 }}
      >
        <View style={{ paddingHorizontal: 6, height: 15, borderRadius: 8, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, justifyContent: "center" }}>
          <Txt tone="sub" className="text-[10px] font-bold" style={{ lineHeight: 12 }}>
            …
          </Txt>
        </View>
      </Pressable>
    );
  }
  const border = failed ? colors.hot : age === "fresh" ? withAlpha(colors.accent, 0.55) : colors.line;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}：${text}${sending ? "（送っています）" : failed ? "（送れませんでした）" : ""}`}
      onPress={onPress}
      style={{
        position: "absolute",
        bottom: FOOT_Y + 2,
        alignSelf: "center",
        alignItems: "center",
        opacity: age === "old" ? 0.62 : age === "recent" ? 0.88 : 1,
        transform: [{ translateX: shift }],
      }}
    >
      <View
        style={{
          maxWidth: 156,
          minWidth: 40,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingVertical: 5,
          paddingHorizontal: 9,
          borderRadius: 14,
          backgroundColor: colors.panel,
          borderWidth: 1.5,
          borderColor: border,
        }}
      >
        {info?.image && !say && isMediaUrl(info.image) ? (
          <Image source={info.image} style={{ width: 30, height: 30, borderRadius: 7 }} contentFit="cover" transition={0} accessible={false} />
        ) : null}
        <View style={{ flexShrink: 1 }}>
          <Txt className={age === "old" ? "text-[11px]" : "text-[11.5px]"} numberOfLines={2} style={{ lineHeight: 15 }}>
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
      {/* しっぽ */}
      <View style={{ width: 9, height: 9, marginTop: -5, backgroundColor: colors.panel, borderRightWidth: 1.5, borderBottomWidth: 1.5, borderColor: border, transform: [{ rotate: "45deg" }] }} />
    </Pressable>
  );
}

/** 演出（♥ リアクション・⚡ Zap・！ 話しかけた）。頭の上にふわっと上がって消える */
function Effects({ pubkey }: { pubkey: string }) {
  const fx = usePlaza((s) => s.fx[pubkey]);
  if (!fx || fx.kind === "hop") return null;
  const glyph = fx.kind === "heart" ? (fx.label && fx.label !== "+" ? fx.label : "❤️") : fx.kind === "zap" ? "⚡" : "❗";
  return (
    <View testID={`plaza-fx-${fx.kind}`} pointerEvents="none" style={{ position: "absolute", bottom: FOOT_Y + 14, alignSelf: "center", flexDirection: "row", gap: 2 }}>
      {fx.kind === "zap" ? (
        // 稲妻：まわりに黄色い輪が広がる
        <View style={{ position: "absolute", top: 6, left: -26, width: 52, height: 52, borderRadius: 26, borderWidth: 3, borderColor: "#ffd24a", opacity: 0.7 }} />
      ) : null}
      {(fx.kind === "heart" ? [0, 1, 2] : [0]).map((i) => (
        <View key={`${fx.id}-${i}`} style={{ marginTop: i === 1 ? -10 : 0 }}>
          <FloatUp play={fx.id} rise={fx.kind === "zap" ? 26 : 36 + i * 6}>
            <Txt style={{ fontSize: fx.kind === "zap" ? 30 : i === 1 ? 20 : 15, lineHeight: fx.kind === "zap" ? 36 : 24 }}>{glyph.length > 4 ? "❤️" : glyph}</Txt>
          </FloatUp>
        </View>
      ))}
    </View>
  );
}

export const Resident = memo(function Resident({ pubkey, post, self = false, say, paused, onPress }: Props) {
  countRender("PlazaResident");
  const { colors } = useTheme();
  const body = usePlaza((s) => s.bodies[pubkey]);
  const shown = usePlaza((s) => !!s.shown[pubkey]);
  const hop = usePlaza((s) => (s.fx[pubkey]?.kind === "hop" || s.fx[pubkey]?.kind === "talk" ? s.fx[pubkey]!.id : 0));
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const info = useMemo(
    () => (post ? bubbleText(post, (pk) => displayName(useUserProfilesStore.getState().profiles.get(pk), pk)) : null),
    [post],
  );
  if (!body) return null;
  const press = () => onPress(pubkey);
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
          shift={talking ? -body.facing * 44 : 0}
        />
        <Effects pubkey={pubkey} />
        {/* 足もとの影（自分は輪を重ねる） */}
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: FOOT_Y - 6,
            width: self ? 44 : 32,
            height: self ? 14 : 9,
            borderRadius: 20,
            backgroundColor: "rgba(0,0,0,0.16)",
            borderWidth: self ? 2 : 0,
            borderColor: withAlpha(colors.accent, 0.8),
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={self ? "自分（押すと広場で話す）" : `${name}（押すと近づいて話しかける）`}
          onPress={press}
          hitSlop={8}
          style={{ height: FOOT_Y + 2, justifyContent: "flex-end", alignItems: "center" }}
        >
          <Hop play={hop}>
            <Steps walking={body.walking} paused={paused} feet={[FOOT, FOOT]}>
              <Head pubkey={pubkey} facing={body.facing} self={self} />
              <Torso pubkey={pubkey} facing={body.facing} waving={talking} />
            </Steps>
          </Hop>
        </Pressable>
        {/* 名札 */}
        <View
          pointerEvents="none"
          style={{
            marginTop: 1,
            maxWidth: BOX_W - 4,
            paddingHorizontal: 6,
            borderRadius: 8,
            backgroundColor: self ? colors.accent : withAlpha(colors.panel, 0.86),
          }}
        >
          <Txt className="text-[10.5px] font-bold" numberOfLines={1} style={{ lineHeight: 15, color: self ? "#ffffff" : colors.fg }}>
            {self ? "あなた" : name}
          </Txt>
        </View>
      </View>
    </Walker>
  );
});
