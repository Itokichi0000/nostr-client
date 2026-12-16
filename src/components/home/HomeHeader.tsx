// ホームのいちばん上。Instagram と同じ形で、見出し（Noroshi）の行と、その下のけむり（ストーリー）の列。
// 一覧を読み進めたらけむりの列をたたみ、先頭近くに戻ったら広げる。
// Zap の花火・ブロックの流れ星（SkyShows）は、この見出しとけむりの上に重ねて上げる。
// リレーの札の点：つながっていないあいだ（開いた直後のつないでいる途中も）は、ゆっくり明るさが変わる（待っていることがわかるように）。
// つながった・切れたに替わったときは、点がぽんっと替わる（ぱっと色だけ替えない）
import { useSimpleMode } from "@/lib/simpleMode";
import { memo, type ReactNode, useEffect, useState } from "react";
import { router } from "expo-router";
import { Animated as RNAnimated, Easing as RNEasing, Platform, Pressable, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Enter } from "@/components/Enter";
import { CURVE, DURATION } from "@/components/motionTokens";
import { Icon } from "@/components/icons/Icon";
import { openRelayStatus } from "@/components/relayStatus";
import { PriceWeather, SceneSky } from "@/components/scene/SceneHeader";
import { BeaconButton } from "@/components/scene2/Beacon";
import { SkyShowLayer } from "@/components/SkyShows";
import { SoftPresence, useHeld } from "@/components/SoftPresence";
import { Txt } from "@/components/Txt";
import { useActiveRelayCount } from "@/hooks/useRelayCount";
import { useWide } from "@/hooks/useWide";
import { useBlockWatcher } from "@/lib/blocks";
import { pulseStyle } from "@/lib/cssLoop";
import { openHelp } from "@/lib/help";
import { countRender } from "@/nostr/diagnostics";
import { TOR_BLUE, TOR_BLUE_BG, useTorChipTone } from "@/nostr/tor/view";
import { ACTION_COLORS } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { StoriesBar, STORIES_ROW_HEIGHT, useStoryRow } from "./StoriesBar";
import { useFortressLeft } from "../settings/SafetySettings";
import { t } from "@/i18n";

const TITLE_HEIGHT = 48;

type Props = {
  /** 一覧を読み進めているあいだは、けむりの列をたたむ */
  compact: boolean;
  right?: ReactNode;
};

/** 明るさがゆっくり変わる時間（半分。読み込み中の影と同じくらい） */
const BREATHE_MS = 900;

/**
 * つながっていないあいだ、点の明るさがゆっくり変わる（iPhone・Android は React Native の Animated で画面の側だけ、
 * Web は CSS のくり返し。JavaScript を毎フレーム動かさない。10-23 章）。つながったら止める
 */
function Breathe({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const [o] = useState(() => new RNAnimated.Value(1));
  useEffect(() => {
    if (reduced || Platform.OS === "web") return;
    const step = (to: number) => RNAnimated.timing(o, { toValue: to, duration: BREATHE_MS, easing: RNEasing.inOut(RNEasing.quad), useNativeDriver: true });
    const loop = RNAnimated.loop(RNAnimated.sequence([step(0.35), step(1)]));
    loop.start();
    return () => {
      loop.stop();
      o.setValue(1);
    };
  }, [o, reduced]);
  if (reduced) return <>{children}</>;
  if (Platform.OS === "web") return <View style={pulseStyle}>{children}</View>;
  return <RNAnimated.View style={{ opacity: o }}>{children}</RNAnimated.View>;
}

type RelayState = "all" | "some" | "none";

/**
 * リレーの札の点。全部つながっている（緑）・一部だけ（アクセントの色）・つながっていない（注意の色で、ゆっくり明るさが変わる）。
 * つながっているときもアクセントの色だと、切れているときの色と見分けにくかった（メインの色が「さくら」だとほぼ同じ色）
 */
function RelayDot({ state: now }: { state: RelayState }) {
  const { colors } = useTheme();
  // 替わったときだけ、ぽんっと出す（はじめに描いたときは動かさない）
  const [state, setState] = useState({ now, n: 0 });
  if (state.now !== now) setState({ now, n: state.n + 1 });
  const color = now === "all" ? ACTION_COLORS.repost : now === "some" ? colors.accent : colors.hot;
  const dot = <View className="h-[7px] w-[7px] rounded-full" style={{ backgroundColor: color }} />;
  return (
    <Enter playKey={state.n > 0 ? `relay${state.n}` : null} kind="pop">
      {now === "none" ? <Breathe>{dot}</Breathe> : dot}
    </Enter>
  );
}

/** 籠城中は、ホームの上に札を出す（押すと安全の設定）。始めたらふわっと出て、終わったら少し縮みながら薄くなって消える */
function FortressBanner() {
  const left = useFortressLeft();
  const on = left > 0;
  // 消えていくあいだは、前の残り時間のまま（「あと 0 分」に替えない）
  const rest = useHeld(on, left);
  return (
    <SoftPresence visible={on}>
      <FortressPill rest={rest} />
    </SoftPresence>
  );
}

function FortressPill({ rest }: { rest: number }) {
  const hours = Math.floor(rest / 3600);
  const text = hours > 0 ? t("あと {h} 時間 {m} 分", { h: hours, m: Math.floor((rest % 3600) / 60) }) : t("あと {m} 分", { m: Math.max(1, Math.ceil(rest / 60)) });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("籠城中（{text}）。知らない人を止めています。押すと安全の設定", { text })}
      onPress={() => router.push({ pathname: "/settings", params: { section: "safety" } })}
      className="mx-[12px] mb-[8px] flex-row items-center gap-[8px] rounded-full bg-soft px-[14px] py-[7px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name="castle" size={15} tone="accent" />
      <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
        {t("籠城中・知らない人を止めています（{text}）", { text })}
      </Txt>
    </Pressable>
  );
}

/** ホームの上。ホームの一覧の新着が届くたびに描き直さない（渡すものが同じなら） */
/**
 * 「N/M リレー」の札。リレーのつながりはこの札だけが見る（見出し・ホームの画面ごと読むと、接続の出入りのたびに
 * ホーム全体と Kemuri の列を描き直して、押すのが遅れていた。10-113 章）
 */
const RelayChip = memo(function RelayChip() {
  const { colors } = useTheme();
  const relays = useActiveRelayCount();
  // Tor のようす（変わったときだけ描き直す）：オフ・Tor で守っている（青）・Tor を待っている・Tor を通らない接続が残っている（注意の色）
  const tone = useTorChipTone();
  const lit = relays.lit;
  const total = Math.max(relays.total, 1);
  const base = t("リレー {total} 個中 {lit} 個につながっています。押すとリレーごとの状態", { total, lit });
  const label =
    tone === "tor"
      ? t("Tor でつながっています。{base}", { base })
      : tone === "waiting"
        ? t("Tor につながるのを待っています。リレーにはまだつないでいません。{base}", { base })
        : tone === "leak"
          ? t("Tor を通らない接続があります。{base}", { base })
          : base;
  // かんたん表示では、ふつうにつながっているあいだは札を出さない（つながらないとき・Tor のときだけ出す）
  const simple = useSimpleMode();
  if (simple && tone === "off" && lit > 0) return null;
  const bg = tone === "tor" ? TOR_BLUE_BG : tone === "leak" ? withAlpha(colors.hot, 0.16) : colors.chip;
  const fg = tone === "tor" ? TOR_BLUE : tone === "leak" ? colors.hot : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={openRelayStatus}
      testID={`relay-chip-${tone}`}
      className="h-[30px] flex-row items-center gap-[5px] rounded-full px-[10px]"
      style={{ backgroundColor: bg }}
    >
      {tone === "off" ? (
        <RelayDot state={lit === 0 ? "none" : lit < total ? "some" : "all"} />
      ) : (
        <View>
          <Icon name="onion" size={14} color={fg ?? colors.sub} weight={2.2} />
        </View>
      )}
      <Txt tone="sub" className="text-[12px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.15} style={fg ? { color: fg } : undefined}>
        {tone === "waiting" ? t("Tor を待っています") : t("{lit}/{total} リレー", { lit, total })}
      </Txt>
    </Pressable>
  );
});

export const HomeHeader = memo(function HomeHeader({ compact, right }: Props) {
  countRender("HomeHeader");
  const insets = useSafeAreaInsets();
  const { light, colors } = useTheme();
  const reduced = useReducedMotion();
  const row = useStoryRow();
  // 広い画面では左のメニューに Noroshi の名前があるので、見出しには出さない
  const { wide } = useWide();
  useBlockWatcher();
  const [width, setWidth] = useState(0);

  const open = !compact && !row.empty;
  const rowHeight = useSharedValue(open ? STORIES_ROW_HEIGHT : 0);
  useEffect(() => {
    const target = open ? STORIES_ROW_HEIGHT : 0;
    rowHeight.value = reduced ? target : withTiming(target, { duration: DURATION.slide, easing: Easing.bezier(CURVE.out[0], CURVE.out[1], CURVE.out[2], CURVE.out[3]) });
  }, [open, reduced, rowHeight]);
  const rowStyle = useAnimatedStyle(() => ({ height: rowHeight.value }));
  const height = insets.top + TITLE_HEIGHT + (open ? STORIES_ROW_HEIGHT : 0);

  return (
    <View style={{ backgroundColor: colors.panel }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {/* 遊び機能（初期オフ）：時刻の空の色を、見出しの地にうすく重ねる */}
      <SceneSky />
      <View className="flex-row items-center justify-between px-[16px]" style={{ marginTop: insets.top, height: TITLE_HEIGHT }}>
        {wide ? (
          <Txt round className="text-[18px]">
            {t("ホーム")}
          </Txt>
        ) : (
          // ロゴと右の並びは見出しの高さに収める（文字を大きくする設定で、さがすボタンが画面の右にはみ出していた）
          // 押すと Noroshi の使い方（解説サイト）を開く
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={t("Noroshi の使い方を開く")}
            onPress={openHelp}
            hitSlop={6}
            className="flex-row items-center gap-[6px]"
            style={({ pressed }) => ({ flexShrink: 1, opacity: pressed ? 0.6 : 1 })}
          >
            <Icon name="flame" size={24} tone="accent" />
            <Txt round className="text-[25px]" numberOfLines={1} maxFontSizeMultiplier={1}>
              Noroshi
            </Txt>
          </Pressable>
        )}
        <View className="flex-row items-center gap-[8px]">
          {/* 遊び機能（初期オフ）：価格の 24 時間の変わり方から決めた天気 */}
          <PriceWeather />
          {/* 遊び機能（初期オン）：狼煙ボタン（空の合図をすぐ上げる） */}
          <BeaconButton />
          <RelayChip />
          {right}
        </View>
      </View>
      <Animated.View style={[{ overflow: "hidden" }, rowStyle]}>{row.empty ? null : <StoriesBar row={row} />}</Animated.View>
      <FortressBanner />
      <SkyShowLayer width={width} height={height} ceiling={insets.top} top={insets.top + TITLE_HEIGHT - 4} day={light} paused={compact} />
    </View>
  );
});
