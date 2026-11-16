// プロフィールの上の部分の 4 つの形（名刺・ひろびろ・ポスター・すっきり）。
// どの形でもバナーがよく見えるように、高さは幅から決める（3:1 前後。広い画面では上限）。
// 中身（名前・数・紹介・ボタン）は ProfileView が作って渡し、ここでは並べ方だけを決める
import { Image } from "expo-image";
import { useState, type ReactNode } from "react";
import { Pressable, View, type LayoutChangeEvent } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { IMAGE_FADE_MS } from "@/lib/imageFade";
import type { ProfileLayoutId } from "@/lib/profileLayout";
import { useSvgId } from "@/lib/svgId";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { mixColor, withAlpha } from "@/theme/themes";
import { Enter } from "../Enter";
import { Icon } from "../icons/Icon";
import { MOTION, staggerDelay } from "../motionTokens";
import { SquishView, useSquish } from "../pressFx";
import { Txt } from "../Txt";
import { ProfileSky } from "./ProfileSky";
import { t } from "@/i18n";

export type StatItem = { key: string; value: ReactNode; label: string; a11y: string; onPress?: () => void; badge?: number };

export type ProfileModel = {
  pubkey: string;
  name: string;
  bot: boolean;
  nip05?: string;
  verified?: boolean | null;
  followsMe?: boolean;
  /** バナー（https のものだけ。なければ空と丘の絵） */
  banner?: string;
  weekly: number;
  onBanner?: () => void;
  /** アイコン（けむりの輪つき）。大きさは形ごとに */
  avatar: (size: number) => ReactNode;
  stats: StatItem[];
  /** 合図・紹介・つながり・札など。形ごとに真ん中寄せか左寄せ */
  body: (align: "center" | "left") => ReactNode;
  actions?: ReactNode;
  /**
   * 開いたときの動き（名刺がすっと上がり、数のタイルが順に出る）の合図。null なら動かさない
   * （タブを替えて見出しを描き直したとき、もう一度動かさない）。渡さなければ pubkey（開くたびに 1 回）
   */
  intro?: string | null;
};

/** 幅を測る（バナーの高さを幅から決めるため）。最初は iPhone の幅として描く */
function useWidth(initial = 390): [number, (e: LayoutChangeEvent) => void] {
  const [w, setW] = useState(initial);
  return [w, (e) => setW(Math.round(e.nativeEvent.layout.width) || initial)];
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 名前・ボット・呼び名・「フォローされています」 */
function NameBlock({ m, align, onImage, size = 24 }: { m: ProfileModel; align: "center" | "left"; onImage?: boolean; size?: number }) {
  const center = align === "center";
  const shadow = onImage ? { textShadowColor: "rgba(0,0,0,0.55)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 } : undefined;
  return (
    <View className={`w-full gap-[4px] ${center ? "items-center" : "items-start"}`}>
      <View className={`max-w-full flex-row flex-wrap items-center gap-x-[8px] gap-y-[4px] ${center ? "justify-center" : ""}`}>
        <Txt
          round
          className={`shrink ${center ? "text-center" : ""}`}
          style={[{ fontSize: size, lineHeight: Math.round(size * 1.3) }, onImage ? { color: "#ffffff" } : null, shadow]}
          numberOfLines={2}
        >
          {m.name}
        </Txt>
        {m.bot ? (
          <View className="flex-row items-center gap-[3px] rounded-[8px] bg-chip px-[7px] py-[2px]" accessibilityLabel={t("ボットのアカウント")}>
            <Icon name="server" size={11} tone="sub" />
            <Txt tone="sub" className="text-[11px] font-bold">
              {t("ボット")}
            </Txt>
          </View>
        ) : null}
      </View>
      {m.nip05 || m.followsMe ? (
        <View className={`max-w-full flex-row flex-wrap items-center gap-[6px] ${center ? "justify-center" : ""}`}>
          {m.nip05 ? (
            <View className="shrink flex-row items-center gap-[4px]">
              {m.verified ? <Icon name="check" size={14} tone="accent" color={onImage ? "#ffffff" : undefined} weight={2.6} /> : null}
              <Txt
                tone={onImage ? "panel" : m.verified ? "accent" : "sub"}
                className="shrink text-[13px] font-bold"
                numberOfLines={1}
                style={[m.verified === false ? { textDecorationLine: "line-through" } : null, onImage ? { color: "#ffffff", opacity: 0.92 } : null, shadow]}
                accessibilityLabel={`NIP-05 ${m.nip05}${m.verified ? t("、確認済み") : m.verified === false ? t("、確認できません") : ""}`}
              >
                {m.nip05.replace(/^_@/, "")}
              </Txt>
            </View>
          ) : null}
          {m.followsMe ? (
            <View className="rounded-[8px] bg-soft px-[7px] py-[2px]">
              <Txt tone="accent" className="text-[11px] font-bold">
                {t("フォローされています")}
              </Txt>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** 数の 1 マス。soft は、名刺の色をうすく混ぜた、下に厚みのあるぷっくりしたタイル。押すと沈み、離すとばねで戻る */
function StatCell({ s, variant, index = 0 }: { s: StatItem; variant: "soft" | "plain"; index?: number }) {
  const { colors, light } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  const squish = useSquish(variant === "soft" ? MOTION.press : 1);
  // ポップ：タイルごとに札の色を順に（黄・ピンク・水色・黄緑）、太い線とずらした影
  const popFill = [skin.hi.tab, skin.hi.like, skin.hi.reply, skin.hi.repost][index % 4];
  const tile =
    variant === "soft" && pop
      ? { borderRadius: 16, backgroundColor: popFill, borderWidth: chipLine, borderColor: skin.ink, boxShadow: `2px 2px 0 ${skin.ink}`, marginRight: 2, marginBottom: 2 }
      : variant === "soft"
      ? {
          borderRadius: 18,
          backgroundColor: mixColor(colors.panel, colors.accent, light ? 0.09 : 0.14),
          borderBottomWidth: 3.5,
          borderBottomColor: mixColor(colors.panel, colors.accent, light ? 0.3 : 0.36),
        }
      : null;
  return (
    <Pressable
      accessibilityRole={s.onPress ? "link" : undefined}
      accessibilityLabel={s.a11y}
      disabled={!s.onPress}
      onPress={s.onPress}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      className="flex-1"
      // 関数の style には地の色を書かない（NativeWind が落とすことがある。10-14 章）。地は中の View に。
      // 沈むのはタイル（soft）。文の中の数（plain）は薄くするだけ
      style={({ pressed }) => ({ opacity: pressed && variant === "plain" ? 0.6 : 1 })}
    >
      <SquishView style={squish.style}>
        <View className={`items-center gap-[2px] ${variant === "soft" ? "py-[9px]" : "py-[4px]"}`} style={tile}>
        <View className="h-[24px] flex-row items-center gap-[4px]">
          {typeof s.value === "string" ? (
            <Txt round className="text-[19px] leading-[24px]" style={variant === "soft" && pop ? { color: skin.hi.hiText } : undefined}>
              {s.value}
            </Txt>
          ) : (
            s.value
          )}
          {s.badge ? (
            <View className="min-w-[17px] items-center rounded-full bg-hot px-[5px] py-[1px]">
              <Txt tone="panel" className="text-[10px] font-bold">
                {s.badge > 99 ? "99+" : s.badge}
              </Txt>
            </View>
          ) : null}
        </View>
        <Txt tone="sub" className="text-[11px] font-bold" numberOfLines={1} style={variant === "soft" && pop ? { color: skin.hi.hiText, opacity: 0.8 } : undefined}>
          {s.label}
        </Txt>
        </View>
      </SquishView>
    </Pressable>
  );
}

/** playKey を渡すと（null でも）タイルを Enter で包む（null のあいだは動かさない。合図が null に変わっても、タイルを作り直さない） */
function StatRow({ stats, variant, playKey }: { stats: StatItem[]; variant: "soft" | "plain"; playKey?: string | null }) {
  return (
    <View className="w-full flex-row" style={variant === "soft" ? { gap: 7 } : undefined}>
      {stats.map((s, i) =>
        playKey !== undefined ? (
          // 開いたとき、数のタイルが左から順にぽんっと出る
          <Enter key={s.key} playKey={playKey} kind="pop" delay={180 + staggerDelay(i)} style={{ flex: 1 }}>
            <StatCell s={s} variant={variant} index={i} />
          </Enter>
        ) : (
          <StatCell key={s.key} s={s} variant={variant} index={i} />
        ),
      )}
    </View>
  );
}

/** X のような、文の中の数（「12 フォロー中 · 7 今週の投稿」）。数が絵のもの（フォロワー・足あと）は札にする */
function StatInline({ stats }: { stats: StatItem[] }) {
  return (
    <View className="w-full flex-row flex-wrap items-center gap-x-[14px] gap-y-[6px]">
      {stats.map((s) => (
        <Pressable
          key={s.key}
          accessibilityRole={s.onPress ? "link" : undefined}
          accessibilityLabel={s.a11y}
          disabled={!s.onPress}
          onPress={s.onPress}
          hitSlop={6}
          className="flex-row items-center gap-[4px]"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          {typeof s.value === "string" ? (
            <Txt round className="text-[15px]">
              {s.value}
            </Txt>
          ) : null}
          <Txt tone="sub" className="text-[13px] font-bold">
            {s.label}
          </Txt>
          {s.badge ? (
            <View className="min-w-[17px] items-center rounded-full bg-hot px-[5px] py-[1px]">
              <Txt tone="panel" className="text-[10px] font-bold">
                {s.badge > 99 ? "99+" : s.badge}
              </Txt>
            </View>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

/** 名刺の上の淡い光（その人の名刺の色） */
function CardGlow() {
  const { colors } = useTheme();
  const gid = useSvgId("cardglow");
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, height: 150 }}>
      <Svg width="100%" height="100%" viewBox="0 0 390 150" preserveAspectRatio="xMidYMid slice">
        <Defs>
          <LinearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.accent} stopOpacity={0.26} />
            <Stop offset="1" stopColor={colors.accent} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={390} height={150} fill={`url(#${gid})`} />
      </Svg>
    </View>
  );
}

/** 名刺のアイコンの大きさ（半分をバナーに重ねる） */
const CARD_AVATAR = 104;
/** アイコンの外の大きさ（けむりの輪の 4 と、まわりの白いふち 5 × 2） */
const CARD_AVATAR_OUTER = CARD_AVATAR + 4 + 10;

/**
 * 名刺：幅いっぱいのバナー（ほとんど隠さない）の下に、その人の色のふちと厚みのある、ぷっくりした名刺。
 * アイコンは名刺の上の真ん中に、半分だけバナーに重ねる（2026-11-01 本人の依頼「プロフの UI をもっといい感じに」）
 */
function CardLayout({ m }: { m: ProfileModel }) {
  const { colors, light } = useTheme();
  const { pop, skin, line } = useSkin();
  const intro = m.intro === undefined ? m.pubkey : m.intro;
  const [w, onLayout] = useWidth();
  const h = clamp(w / 2.2, 160, 280);
  const half = Math.round(CARD_AVATAR_OUTER / 2);
  return (
    <View onLayout={onLayout}>
      <ProfileSky banner={m.banner} weekly={m.weekly} onPress={m.onBanner ?? (() => {})} ground="transparent" height={h} />
      {/* 開いたとき、名刺がすっと上がってくる */}
      <Enter playKey={intro} style={{ marginTop: -24, paddingHorizontal: 12 }}>
        <View
          className={`items-center pb-[16px] ${pop ? "px-[12px]" : "overflow-hidden px-[16px]"}`}
          style={
            pop
              ? {
                  // ポップ：太い線とずらした影の名刺（影が切れないよう overflow は付けない）
                  borderRadius: Math.min(skin.radius + 6, 28),
                  backgroundColor: colors.panel,
                  borderWidth: line,
                  borderColor: skin.ink,
                  boxShadow: `${skin.shadow}px ${skin.shadow}px 0 ${skin.shadowColors[0]}`,
                  marginRight: skin.shadow,
                  paddingTop: half + 10,
                }
              : {
                  borderRadius: 30,
                  backgroundColor: colors.panel,
                  borderWidth: 2,
                  borderColor: mixColor(colors.panel, colors.accent, light ? 0.28 : 0.34),
                  borderBottomWidth: 6,
                  borderBottomColor: mixColor(colors.panel, colors.accent, light ? 0.55 : 0.5),
                  paddingTop: half + 10,
                }
          }
        >
          {pop ? null : <CardGlow />}
          <View className="mt-[4px] w-full">
            <NameBlock m={m} align="center" size={25} />
          </View>
          <View className="mt-[14px] w-full">
            <StatRow stats={m.stats} variant="soft" playKey={intro} />
          </View>
          {m.body("center")}
          {m.actions ? <View className={`mt-[16px] w-full flex-row items-center ${pop ? "gap-[6px]" : "gap-[8px]"}`}>{m.actions}</View> : null}
        </View>
        {/* アイコン：名刺の上の真ん中に、半分をバナーに重ねる（名刺の中に入れると角の丸みで切れるので、上に重ねる） */}
        <View pointerEvents="box-none" className="absolute left-0 right-0 items-center" style={{ top: -half }}>
          <View
            className="rounded-full"
            style={pop ? { padding: 3, backgroundColor: colors.panel, borderWidth: line, borderColor: skin.ink, boxShadow: `3px 3px 0 ${skin.ink}`, marginRight: skin.shadow } : { padding: 5, backgroundColor: colors.panel }}
          >
            {m.avatar(CARD_AVATAR)}
          </View>
        </View>
      </Enter>
    </View>
  );
}

/** ひろびろ（X のような形）：3:1 のバナー、左にアイコンを重ね、文は左寄せ */
function WideLayout({ m }: { m: ProfileModel }) {
  const [w, onLayout] = useWidth();
  const { pop, skin, chipLine } = useSkin();
  const h = clamp(w / 3, 120, 230);
  return (
    <View onLayout={onLayout}>
      <ProfileSky banner={m.banner} weekly={m.weekly} onPress={m.onBanner ?? (() => {})} ground="transparent" height={h} />
      <View className="px-[16px]">
        {(
          <View>
            <View className="flex-row items-end" style={{ marginTop: -44 }}>
              <View className="rounded-full bg-page p-[4px]" style={pop ? { borderWidth: chipLine, borderColor: skin.ink, padding: 3 } : undefined}>
                {m.avatar(84)}
              </View>
            </View>
            <View className="mt-[8px]">
              <NameBlock m={m} align="left" size={23} />
            </View>
            {m.body("left")}
            <View className="mt-[12px]">
              <StatInline stats={m.stats} />
            </View>
            {m.actions ? <View className="mt-[14px] w-full flex-row items-center gap-[8px]">{m.actions}</View> : null}
          </View>
        )}
      </View>
    </View>
  );
}

/** ポスター：バナーを大きな写真にして、下を暗くして名前を白で重ねる。うしろの地にもバナーの色をにじませる */
function PosterLayout({ m }: { m: ProfileModel }) {
  const { colors } = useTheme();
  const { pop, skin, line } = useSkin();
  const [w, onLayout] = useWidth();
  const h = clamp(w / 1.45, 250, 380);
  const shade = useSvgId("postershade");
  const wash = useSvgId("posterwash");
  return (
    <View onLayout={onLayout}>
      {/* うしろの地：バナーをぼかして、下へ画面の地の色に溶かす */}
      {m.banner ? (
        <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, height: h + 260 }}>
          <Image source={m.banner} style={{ width: "100%", height: "100%", opacity: 0.55 }} contentFit="cover" blurRadius={40} transition={IMAGE_FADE_MS} />
          <Svg style={{ position: "absolute", left: 0, top: 0 }} width="100%" height="100%" viewBox="0 0 10 10" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={wash} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={colors.page} stopOpacity={0} />
                <Stop offset="0.55" stopColor={colors.page} stopOpacity={0.55} />
                <Stop offset="1" stopColor={colors.page} stopOpacity={1} />
              </LinearGradient>
            </Defs>
            <Rect x={0} y={0} width={10} height={10} fill={`url(#${wash})`} />
          </Svg>
        </View>
      ) : null}
      <View className="px-[12px] pt-[10px]">
        <View
          className="overflow-hidden rounded-[30px]"
          // ポップは太い線（ずらした影は overflow で切れるので付けない）
          style={pop ? { height: h, borderWidth: line, borderColor: skin.ink } : { height: h, boxShadow: `0 16px 36px ${withAlpha("#000000", 0.22)}` }}
        >
          <ProfileSky banner={m.banner} weekly={m.weekly} onPress={m.onBanner ?? (() => {})} ground={colors.page} height={h} />
          {/* 下を暗くして、名前を読みやすく */}
          <Svg pointerEvents="none" style={{ position: "absolute", left: 0, bottom: 0 }} width="100%" height={Math.round(h * 0.62)} viewBox="0 0 10 10" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={shade} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#000000" stopOpacity={0} />
                <Stop offset="1" stopColor="#000000" stopOpacity={0.62} />
              </LinearGradient>
            </Defs>
            <Rect x={0} y={0} width={10} height={10} fill={`url(#${shade})`} />
          </Svg>
          <View pointerEvents="box-none" className="absolute bottom-0 left-0 right-0 flex-row items-end gap-[12px] px-[16px] pb-[16px]">
            <View className="rounded-full p-[3px]" style={{ backgroundColor: "rgba(255,255,255,0.85)" }}>
              {m.avatar(72)}
            </View>
            <View className="flex-1 pb-[2px]" pointerEvents="box-none">
              <NameBlock m={m} align="left" onImage size={24} />
            </View>
          </View>
        </View>
      </View>
      <View className="px-[16px] pt-[12px]">
        {(
          <View>
            <StatRow stats={m.stats} variant="soft" />
            {m.body("left")}
            {m.actions ? <View className="mt-[14px] w-full flex-row items-center gap-[8px]">{m.actions}</View> : null}
          </View>
        )}
      </View>
    </View>
  );
}

/** すっきり（Instagram のような形）：角の丸いバナー、その下にアイコンと数を横に */
function SimpleLayout({ m }: { m: ProfileModel }) {
  const [w, onLayout] = useWidth();
  const { pop, skin, line } = useSkin();
  const h = clamp((w - 24) / 2.6, 120, 220);
  return (
    <View onLayout={onLayout} className="px-[12px] pt-[10px]">
      <View className="overflow-hidden rounded-[22px] border border-line" style={pop ? { height: h, borderWidth: line, borderColor: skin.ink } : { height: h }}>
        <ProfileSky banner={m.banner} weekly={m.weekly} onPress={m.onBanner ?? (() => {})} ground="transparent" height={h} />
      </View>
      <View className="px-[4px]">
        {(
          <View>
            <View className="mt-[12px] flex-row items-center gap-[10px]">
              {m.avatar(84)}
              <View className="flex-1">
                <StatRow stats={m.stats} variant="plain" />
              </View>
            </View>
            <View className="mt-[10px]">
              <NameBlock m={m} align="left" size={20} />
            </View>
            {m.body("left")}
            {m.actions ? <View className="mt-[14px] w-full flex-row items-center gap-[8px]">{m.actions}</View> : null}
          </View>
        )}
      </View>
    </View>
  );
}

export function ProfileLayout({ layout, model }: { layout: ProfileLayoutId; model: ProfileModel }) {
  return (
    <View testID={`profile-layout-${layout}`}>
      {layout === "wide" ? (
        <WideLayout m={model} />
      ) : layout === "poster" ? (
        <PosterLayout m={model} />
      ) : layout === "simple" ? (
        <SimpleLayout m={model} />
      ) : (
        <CardLayout m={model} />
      )}
    </View>
  );
}
