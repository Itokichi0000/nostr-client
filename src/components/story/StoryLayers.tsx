// Kemuri に重ねるもの（置いた文字・ステッカー・手描きの線）を描く。見る画面・作る画面の見本・記録の小さなマスで同じものを使う。
// 位置は Kemuri の画面の左上を 0、右下を 1000 とした値（置いたものの中心）。大きさは画面の幅に合わせる（幅 390 のとき 100% が基準）。
// ステッカーは押せる形の土台：onPressSticker を渡すと押せる（読み上げの名前つき）。答えの集計は results で渡す（StickerFace がそのまま描く）。
// 色は useTheme のトークン（ステッカーの札）。置いた文字の色は Kemuri の中身の色（タグに入っている値）
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Animated, Easing, Pressable, View, type LayoutChangeEvent } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import Svg from "react-native-svg";

import { useProfileValue } from "@nostr-dev-kit/react";

import { Txt } from "@/components/Txt";
import { InkLayers } from "@/components/draw/InkLayers";
import { t } from "@/i18n";
import { useNow } from "@/lib/clock";
import { decodeDoodle } from "@/lib/doodleCodec";
import { displayName } from "@/lib/format";
import { hostLabel } from "@/lib/urlParts";
import { countdownLeft, MAX_INK_CHARS, percentOf, STORY_COORD, type StickerResult, type StorySticker, type StoryText } from "@/nostr/storyStickers";
import { ACTION_COLORS } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { storyFontFamily, storyTextPaint } from "@/theme/storyLook";

/** 大きさの基準の幅（この幅のとき、scale 100 が基準の大きさ） */
const BASE_W = 390;

export type StoryLayersProps = {
  texts?: readonly StoryText[];
  stickers?: readonly StorySticker[];
  /** 手描きの線（lib/doodleCodec.ts の形） */
  ink?: string | null;
  /** 記録の小さなマス：押せない・細かい文字を省く */
  compact?: boolean;
  /** ステッカーを押したとき（渡さなければ押せない） */
  onPressSticker?: (s: StorySticker) => void;
  /** ステッカーの答えの集計（ステッカーの id → 結果）。あれば札に割合を出す */
  results?: Readonly<Record<string, StickerResult | undefined>>;
  /** ステッカーの札を自分で描くとき（作る画面の動かせる形など）。null を返すとふつうの札 */
  renderSticker?: (s: StorySticker, unit: number) => ReactNode | null;
  /** 文字を自分で描くとき（作る画面で動かす形など）。null を返すとふつうの文字 */
  renderText?: (s: StoryText, unit: number) => ReactNode | null;
};

/** Kemuri の上に、置いたもの全部を重ねる（中身いっぱいに広がる。押せるのはステッカーだけ） */
export function StoryLayers({ texts, stickers, ink, compact = false, onPressSticker, results, renderSticker, renderText }: StoryLayersProps) {
  const [area, setArea] = useState<{ w: number; h: number } | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!area || Math.abs(area.w - width) > 0.5 || Math.abs(area.h - height) > 0.5) setArea({ w: width, h: height });
  };
  const empty = !texts?.length && !stickers?.length && !ink;
  if (empty) return null;
  const unit = area ? area.w / BASE_W : 1;
  return (
    <View pointerEvents="box-none" onLayout={onLayout} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
      {area && ink ? <InkOverlay ink={ink} /> : null}
      {area
        ? texts?.map((s) => (
            <PlacedBox key={s.id} x={s.x} y={s.y} rotate={s.rotate} area={area} touchable={!compact && !!renderText}>
              {renderText?.(s, unit) ?? <StoryTextFace text={s} unit={unit} compact={compact} />}
            </PlacedBox>
          ))
        : null}
      {area
        ? stickers?.map((s) => (
            <PlacedBox key={s.id} x={s.x} y={s.y} rotate={0} area={area} touchable={!compact && !!(onPressSticker || renderSticker)}>
              {renderSticker?.(s, unit) ?? (
                <StickerPress sticker={s} onPress={compact ? undefined : onPressSticker}>
                  <StickerFace sticker={s} unit={unit * (s.scale / 100)} compact={compact} result={results?.[s.id]} />
                </StickerPress>
              )}
            </PlacedBox>
          ))
        : null}
    </View>
  );
}

/** 置いたものを、中心が (x, y) になるように置く（大きさを測ってからずらす。測るまでは見せない） */
function PlacedBox({ x, y, rotate, area, touchable, children }: { x: number; y: number; rotate: number; area: { w: number; h: number }; touchable: boolean; children: ReactNode }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const cx = (x / STORY_COORD) * area.w;
  const cy = (y / STORY_COORD) * area.h;
  return (
    <View
      pointerEvents={touchable ? "box-none" : "none"}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (!size || Math.abs(size.w - width) > 0.5 || Math.abs(size.h - height) > 0.5) setSize({ w: width, h: height });
      }}
      style={{
        position: "absolute",
        left: cx - (size?.w ?? 0) / 2,
        top: cy - (size?.h ?? 0) / 2,
        maxWidth: area.w * 0.92,
        opacity: size ? 1 : 0,
        transform: rotate ? [{ rotate: `${rotate}deg` }] : undefined,
      }}
    >
      {children}
    </View>
  );
}

// ─── 置いた文字 ────────────────────────────────────────

/** 置いた文字 1 つ（書体・色・寄せ・地） */
export const StoryTextFace = memo(function StoryTextFace({ text, unit, compact = false }: { text: StoryText; unit: number; compact?: boolean }) {
  const size = Math.max(compact ? 5 : 10, Math.round(24 * unit * (text.scale / 100)));
  const paint = storyTextPaint(text.color, text.bg);
  return (
    <View
      style={{
        backgroundColor: paint.plate ?? undefined,
        borderRadius: Math.round(size * 0.35),
        paddingHorizontal: paint.plate ? Math.round(size * 0.4) : 0,
        paddingVertical: paint.plate ? Math.round(size * 0.18) : 0,
      }}
    >
      <Txt
        maxFontSizeMultiplier={1}
        accessibilityLabel={text.text}
        style={{
          color: paint.ink,
          fontFamily: storyFontFamily(text.font),
          fontSize: size,
          lineHeight: Math.round(size * 1.3),
          textAlign: text.align,
          // 地のない文字は、写真の上でも読めるよう影を付ける
          ...(paint.plate ? null : { textShadowColor: "rgba(0,0,0,0.45)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 }),
        }}
      >
        {text.text}
      </Txt>
    </View>
  );
});

// ─── 手描きの線 ────────────────────────────────────────

/** 手描きの線（紙の大きさの座標を、Kemuri の画面いっぱいに伸ばして描く） */
const InkOverlay = memo(function InkOverlay({ ink }: { ink: string }) {
  const doc = useMemo(() => decodeDoodle(ink, MAX_INK_CHARS), [ink]);
  if (!doc) return null;
  const sheet = { w: doc.w, h: doc.h };
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${doc.w} ${doc.h}`} preserveAspectRatio="none">
        <InkLayers strokes={doc.strokes} paper={null} sheet={sheet} />
      </Svg>
    </View>
  );
});

// ─── ステッカー ───────────────────────────────────────

/** ステッカーの読み上げの名前 */
export function stickerLabel(s: StorySticker): string {
  switch (s.type) {
    case "poll":
      return t("投票：{q}", { q: s.question });
    case "quiz":
      return t("クイズ：{q}", { q: s.question });
    case "question":
      return t("質問：{q}", { q: s.prompt });
    case "slider":
      return t("絵文字スライダー：{q}", { q: `${s.emoji} ${s.prompt}`.trim() });
    case "countdown":
      return t("カウントダウン：{q}", { q: s.title });
    case "mention":
      return t("メンション");
    case "link":
      return t("リンク：{q}", { q: s.label || hostLabel(s.url) });
    case "addyours":
      return t("あなたも：{q}", { q: s.prompt });
  }
}

function StickerPress({ sticker, onPress, children }: { sticker: StorySticker; onPress?: (s: StorySticker) => void; children: ReactNode }) {
  if (!onPress) return <View accessibilityLabel={stickerLabel(sticker)}>{children}</View>;
  return (
    <Pressable onPress={() => onPress(sticker)} accessibilityRole="button" accessibilityLabel={stickerLabel(sticker)} hitSlop={6}>
      {children}
    </Pressable>
  );
}

/** ステッカーの札（unit：幅 390 を 1 とした大きさに、ステッカーの大きさを掛けたもの） */
export const StickerFace = memo(function StickerFace({
  sticker,
  unit,
  compact = false,
  result,
  onChoose,
}: {
  sticker: StorySticker;
  unit: number;
  compact?: boolean;
  result?: StickerResult;
  /** 投票・クイズの選択肢を押したとき（見る画面。渡すと選択肢が押せる。答えたあとは押せない） */
  onChoose?: (index: number) => void;
}) {
  const { colors } = useTheme();
  const u = Math.max(0.25, unit);
  const px = (n: number) => Math.round(n * u);
  const card = { backgroundColor: colors.panel, borderRadius: px(16), paddingHorizontal: px(12), paddingVertical: px(10), width: px(230) };
  const title = { fontSize: px(15), lineHeight: px(20), fontWeight: "700" as const, color: colors.fg, textAlign: "center" as const };
  const small = { fontSize: px(12), lineHeight: px(16), color: colors.sub };
  switch (sticker.type) {
    case "poll":
    case "quiz": {
      const counts = result && (result.type === "poll" || result.type === "quiz") ? result : null;
      const answered = counts?.mine != null;
      return (
        <View style={card}>
          <Txt maxFontSizeMultiplier={1} numberOfLines={compact ? 2 : 4} style={title}>
            {sticker.question}
          </Txt>
          <View style={{ gap: px(6), marginTop: px(8) }}>
            {sticker.options.map((o, i) => {
              const pct = counts ? percentOf(counts.counts[i] ?? 0, counts.total) : null;
              const isRight = sticker.type === "quiz" && answered && i === sticker.correct;
              const isWrongMine = sticker.type === "quiz" && answered && counts?.mine === i && i !== sticker.correct;
              const isMine = counts?.mine === i;
              const rowStyle = {
                borderRadius: px(10),
                backgroundColor: colors.chip,
                borderWidth: isMine || isRight ? Math.max(1, px(2)) : 0,
                // クイズ：正解は緑、自分のちがう答えは赤
                borderColor: isRight ? ACTION_COLORS.repost : isWrongMine ? colors.hot : colors.accent,
                overflow: "hidden" as const,
                minHeight: px(32),
                justifyContent: "center" as const,
              };
              const fill = isRight ? ACTION_COLORS.repost : isWrongMine ? colors.hot : colors.soft;
              const inner = (
                <>
                  {answered && pct !== null ? <GrowBar pct={pct} color={fill} faint={isRight || isWrongMine} /> : null}
                  <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: px(10) }}>
                    <Txt maxFontSizeMultiplier={1} numberOfLines={1} style={{ flex: 1, fontSize: px(13), color: colors.fg, fontWeight: "600" }}>
                      {o}
                    </Txt>
                    {answered && pct !== null ? (
                      <Txt maxFontSizeMultiplier={1} style={{ fontSize: px(12), color: colors.sub, fontWeight: "700" }}>
                        {pct}%
                      </Txt>
                    ) : null}
                  </View>
                </>
              );
              if (onChoose && !answered)
                return (
                  <Pressable
                    key={i}
                    accessibilityRole="button"
                    accessibilityLabel={t("{q} に「{o}」と答える", { q: sticker.question, o })}
                    onPress={() => onChoose(i)}
                    style={rowStyle}
                  >
                    {inner}
                  </Pressable>
                );
              return (
                <View key={i} style={rowStyle} accessibilityLabel={answered && pct !== null ? t("{o}：{pct}%", { o, pct }) : undefined}>
                  {inner}
                </View>
              );
            })}
          </View>
        </View>
      );
    }
    case "question":
      return (
        <View style={card}>
          <Txt maxFontSizeMultiplier={1} numberOfLines={compact ? 2 : 4} style={title}>
            {sticker.prompt}
          </Txt>
          {compact ? null : (
            <View style={{ marginTop: px(8), borderRadius: px(10), backgroundColor: colors.chip, paddingVertical: px(8), paddingHorizontal: px(10) }}>
              <Txt maxFontSizeMultiplier={1} style={{ ...small, textAlign: "center" }}>
                {result?.type === "question" && result.mine ? result.mine : t("答えを書く")}
              </Txt>
            </View>
          )}
        </View>
      );
    case "slider": {
      const r = result?.type === "slider" ? result : null;
      const at = r?.mine ?? null;
      return (
        <View style={card}>
          {sticker.prompt ? (
            <Txt maxFontSizeMultiplier={1} numberOfLines={compact ? 1 : 3} style={title}>
              {sticker.prompt}
            </Txt>
          ) : null}
          <View style={{ marginTop: px(10), height: px(28), justifyContent: "center" }}>
            <View style={{ height: px(6), borderRadius: px(3), backgroundColor: colors.chip }} />
            {r?.average != null ? <View style={{ position: "absolute", left: `${r.average}%`, width: px(4), height: px(14), marginLeft: -px(2), borderRadius: px(2), backgroundColor: colors.sub }} /> : null}
            <Txt maxFontSizeMultiplier={1} style={{ position: "absolute", left: `${at ?? 50}%`, marginLeft: -px(13), fontSize: px(24), lineHeight: px(28) }}>
              {sticker.emoji}
            </Txt>
          </View>
          {r?.average != null && !compact ? (
            <Txt maxFontSizeMultiplier={1} style={{ ...small, textAlign: "center", marginTop: px(4) }}>
              {t("みんなの平均 {n}", { n: r.average })}
            </Txt>
          ) : null}
        </View>
      );
    }
    case "countdown":
      return <CountdownFace sticker={sticker} unit={u} compact={compact} />;
    case "mention":
      return <MentionFace pubkey={sticker.pubkey} unit={u} />;
    case "link":
      return (
        <View style={{ ...card, width: undefined, flexDirection: "row", alignItems: "center", gap: px(6), borderRadius: px(999), paddingVertical: px(7) }}>
          <Txt maxFontSizeMultiplier={1} style={{ fontSize: px(14) }}>
            🔗
          </Txt>
          <Txt maxFontSizeMultiplier={1} numberOfLines={1} style={{ fontSize: px(14), color: colors.accent, fontWeight: "700", maxWidth: px(220) }}>
            {sticker.label || hostLabel(sticker.url)}
          </Txt>
        </View>
      );
    case "addyours":
      return (
        <View style={card}>
          <Txt maxFontSizeMultiplier={1} style={{ ...small, textAlign: "center", fontWeight: "700", color: colors.accent }}>
            {t("あなたも")}
          </Txt>
          <Txt maxFontSizeMultiplier={1} numberOfLines={compact ? 2 : 3} style={{ ...title, marginTop: px(4) }}>
            {sticker.prompt}
          </Txt>
          {compact ? null : (
            <View style={{ marginTop: px(8), borderRadius: px(999), backgroundColor: colors.accent, paddingVertical: px(6) }}>
              <Txt maxFontSizeMultiplier={1} style={{ fontSize: px(13), color: colors.panel, fontWeight: "700", textAlign: "center" }}>
                {t("参加する")}
              </Txt>
            </View>
          )}
        </View>
      );
  }
});

/** 投票・クイズの割合の棒。答えたとき 0 から伸びる（React Native の Animated。ステッカーは 10 個までなので重くない） */
function GrowBar({ pct, color, faint }: { pct: number; color: string; faint: boolean }) {
  const reduced = useReducedMotion();
  const [v] = useState(() => new Animated.Value(reduced ? 1 : 0));
  useEffect(() => {
    if (reduced) return;
    const a = Animated.timing(v, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [v, reduced]);
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${pct}%` }}>
      <Animated.View style={{ flex: 1, backgroundColor: color, opacity: faint ? 0.28 : 1, transformOrigin: "left", transform: [{ scaleX: v }] }} />
    </View>
  );
}

/** 残りの時間の文（日・時間・分） */
export function countdownText(left: number): string {
  if (left <= 0) return t("終わりました");
  const d = Math.floor(left / 86400);
  const h = Math.floor((left % 86400) / 3600);
  const m = Math.floor((left % 3600) / 60);
  if (d > 0) return t("あと {d} 日 {h} 時間", { d, h });
  if (h > 0) return t("あと {h} 時間 {m} 分", { h, m });
  return t("あと {m} 分", { m: Math.max(1, m) });
}

function CountdownFace({ sticker, unit, compact }: { sticker: Extract<StorySticker, { type: "countdown" }>; unit: number; compact: boolean }) {
  const { colors } = useTheme();
  // 1 分ごとに描き直す（分までしか出さない）
  const now = useNow();
  const px = (n: number) => Math.round(n * unit);
  return (
    <View style={{ backgroundColor: colors.panel, borderRadius: px(16), paddingHorizontal: px(12), paddingVertical: px(10), width: px(210) }}>
      <Txt maxFontSizeMultiplier={1} numberOfLines={compact ? 1 : 2} style={{ fontSize: px(15), lineHeight: px(20), fontWeight: "700", color: colors.fg, textAlign: "center" }}>
        {sticker.title}
      </Txt>
      <Txt maxFontSizeMultiplier={1} style={{ fontSize: px(18), lineHeight: px(24), fontWeight: "800", color: colors.accent, textAlign: "center", marginTop: px(4) }}>
        {countdownText(countdownLeft(sticker.endsAt, now))}
      </Txt>
    </View>
  );
}

function MentionFace({ pubkey, unit }: { pubkey: string; unit: number }) {
  const { colors } = useTheme();
  const profile = useProfileValue(pubkey);
  const px = (n: number) => Math.round(n * unit);
  return (
    <View style={{ backgroundColor: colors.panel, borderRadius: px(999), paddingHorizontal: px(12), paddingVertical: px(6) }}>
      <Txt maxFontSizeMultiplier={1} numberOfLines={1} style={{ fontSize: px(15), fontWeight: "800", color: colors.accent, maxWidth: px(240) }}>
        @{displayName(profile, pubkey)}
      </Txt>
    </View>
  );
}
