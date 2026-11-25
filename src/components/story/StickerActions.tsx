// Kemuri を見る画面で、ステッカーを押して答える（Instagram のストーリーのステッカーと同じ動き）。
//   - 投票：押すと答えを送り、割合の棒が 0 から伸びる。クイズ：正解は緑、ちがうと赤で小さく首を振る
//   - 絵文字スライダー：引いて離すと答えを送り、絵文字が飛ぶ。触っているあいだは Kemuri を止め、はらう動きにしない（grab）
//   - 質問：押すと答えを打つ箱（QuestionBox）。カウントダウン：残り時間を出すだけ
//   - メンション：その人のプロフィール。リンク：URL を見せて確かめてから開く（openUrl）。「あなたも」：そのお題で作る画面へ
//   - 自分の Kemuri のステッカーは答えない（押すと結果の一覧）
// StoryLayers の renderSticker に渡して使う。答えの集計は useStickerResults（1 つのステッカーごと）
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, PanResponder, Pressable, TextInput, View, type LayoutChangeEvent } from "react-native";

import { FxOnce, Kick } from "@/components/Flair";
import { explainReadonly, runAction } from "@/components/note/noteMenu";
import { StickerFace, stickerLabel } from "@/components/story/StoryLayers";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { isHttpUrl, openUrl } from "@/lib/openUrl";
import { stopIfSecret } from "@/lib/secretGuard";
import { hostLabel } from "@/lib/urlParts";
import { answerSticker, useStickerResults } from "@/nostr/storyComments";
import type { StorySticker } from "@/nostr/storyStickers";
import type { Story } from "@/nostr/stories";
import { useTheme } from "@/theme/ThemeProvider";

export type StickerHandlers = {
  story: Story;
  /** 自分の Kemuri（答えない。押すと結果） */
  mine: boolean;
  canSign: boolean;
  /** 触っている・答えを打っているあいだ止める */
  onHold: (on: boolean) => void;
  /** スライダーを触っているあいだ true（見る画面のはらう動きが引き取らないように） */
  onGrab: (on: boolean) => void;
  /** 質問のステッカーを押した */
  onAsk: (s: Extract<StorySticker, { type: "question" }>) => void;
  /** 自分の Kemuri のステッカーを押した（結果を見る） */
  onShowResults: () => void;
};

/** ステッカー 1 つ（押せる形）。unit は StoryLayers が渡す大きさ（ステッカーの大きさを掛ける前） */
export function InteractiveSticker({ sticker, unit, h }: { sticker: StorySticker; unit: number; h: StickerHandlers }) {
  const result = useStickerResults(h.story, sticker);
  const u = unit * (sticker.scale / 100);
  const [shake, setShake] = useState(0);
  const needSign = () => {
    if (h.canSign) return false;
    explainReadonly();
    return true;
  };

  if (h.mine && (sticker.type === "poll" || sticker.type === "quiz" || sticker.type === "slider" || sticker.type === "question"))
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={stickerLabel(sticker)} accessibilityHint={t("答えを見る")} onPress={h.onShowResults}>
        <View pointerEvents="none">
          <StickerFace sticker={sticker} unit={u} result={result} />
        </View>
      </Pressable>
    );

  switch (sticker.type) {
    case "poll":
    case "quiz":
      return (
        <Kick fire={shake} kind="shake">
          <View accessibilityLabel={stickerLabel(sticker)}>
            <StickerFace
              sticker={sticker}
              unit={u}
              result={result}
              onChoose={(i) => {
                if (needSign()) return;
                const wrong = sticker.type === "quiz" && i !== sticker.correct;
                if (wrong) {
                  feedback.error();
                  setShake((n) => n + 1);
                } else feedback.pop(true);
                runAction(() => answerSticker(h.story, sticker, i), null);
              }}
            />
          </View>
        </Kick>
      );
    case "slider":
      return <SliderSticker sticker={sticker} unit={u} h={h} mine={result.type === "slider" ? result.mine : null} average={result.type === "slider" ? result.average : null} needSign={needSign} />;
    case "question":
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={stickerLabel(sticker)}
          onPress={() => {
            if (needSign()) return;
            h.onAsk(sticker);
          }}
        >
          <View pointerEvents="none">
            <StickerFace sticker={sticker} unit={u} result={result} />
          </View>
        </Pressable>
      );
    case "mention":
      return (
        <Pressable accessibilityRole="link" accessibilityLabel={t("メンション：プロフィールを開く")} onPress={() => router.push(`/user/${sticker.pubkey}`)}>
          <View pointerEvents="none">
            <StickerFace sticker={sticker} unit={u} />
          </View>
        </Pressable>
      );
    case "link":
      return (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={stickerLabel(sticker)}
          onPress={() => {
            if (!isHttpUrl(sticker.url)) return;
            h.onHold(true);
            Alert.alert(t("このリンクを開きますか？"), `${hostLabel(sticker.url)}\n${sticker.url}`, [
              { text: t("やめる"), style: "cancel", onPress: () => h.onHold(false) },
              {
                text: t("開く"),
                onPress: () => {
                  h.onHold(false);
                  openUrl(sticker.url);
                },
              },
            ]);
          }}
        >
          <View pointerEvents="none">
            <StickerFace sticker={sticker} unit={u} />
          </View>
        </Pressable>
      );
    case "addyours":
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={stickerLabel(sticker)}
          accessibilityHint={t("このお題で Kemuri を作る")}
          onPress={() => {
            if (needSign()) return;
            router.push({ pathname: "/story-new", params: { addyours: h.story.id, prompt: sticker.prompt } });
          }}
        >
          <View pointerEvents="none">
            <StickerFace sticker={sticker} unit={u} />
          </View>
        </Pressable>
      );
    default:
      return (
        <View accessibilityLabel={stickerLabel(sticker)}>
          <StickerFace sticker={sticker} unit={u} />
        </View>
      );
  }
}

/** 飛ばす絵文字の位置（つまみのまわりに散らす） */
const BURST = [
  { dx: -34, dy: -10 },
  { dx: -12, dy: -28 },
  { dx: 10, dy: -6 },
  { dx: 30, dy: -24 },
  { dx: 0, dy: -44 },
];

/** 絵文字スライダー：つまみを引いて離すと答えを送る。答えたあとは自分の位置とみんなの平均 */
function SliderSticker({
  sticker,
  unit,
  h,
  mine,
  average,
  needSign,
}: {
  sticker: Extract<StorySticker, { type: "slider" }>;
  unit: number;
  h: StickerHandlers;
  mine: number | null;
  average: number | null;
  needSign: () => boolean;
}) {
  const { colors } = useTheme();
  const u = Math.max(0.25, unit);
  const px = (n: number) => Math.round(n * u);
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const [burst, setBurst] = useState(0);
  const startX = useRef(0);
  const widthRef = useRef(0);
  const answered = mine !== null;
  const at = drag ?? mine ?? 0;
  const valueOf = (x: number) => Math.max(0, Math.min(100, Math.round((x / Math.max(1, widthRef.current)) * 100)));
  const handlers = useRef<{ release: (v: number) => void; start: () => boolean; grab: (on: boolean) => void }>({ release: () => {}, start: () => false, grab: () => {} });
  useEffect(() => {
    handlers.current = {
      start: () => !answered && !needSign(),
      grab: (on: boolean) => {
        h.onGrab(on);
        h.onHold(on);
      },
      release: (v: number) => {
        setDrag(null);
        h.onGrab(false);
        h.onHold(false);
        feedback.pop(true);
        setBurst((n) => n + 1);
        runAction(() => answerSticker(h.story, sticker, v), null);
      },
    };
  });
  const pan = useMemo(
    () =>
      // 手の動きのときだけ ref を読む（描くときには読まない）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
      onStartShouldSetPanResponder: () => handlers.current.start(),
      onStartShouldSetPanResponderCapture: () => false,
      onMoveShouldSetPanResponder: () => false,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        handlers.current.grab(true);
        startX.current = e.nativeEvent.locationX;
        setDrag(valueOf(startX.current));
      },
      onPanResponderMove: (_, g) => setDrag(valueOf(startX.current + g.dx)),
      onPanResponderRelease: (_, g) => handlers.current.release(valueOf(startX.current + g.dx)),
      onPanResponderTerminate: () => {
        setDrag(null);
        handlers.current.grab(false);
      },
    }),
    // valueOf は ref だけを読む
     
    [],
  );
  const onLayout = (e: LayoutChangeEvent) => {
    widthRef.current = e.nativeEvent.layout.width;
    setWidth(e.nativeEvent.layout.width);
  };
  return (
    <View
      accessibilityLabel={stickerLabel(sticker)}
      style={{ backgroundColor: colors.panel, borderRadius: px(16), paddingHorizontal: px(14), paddingVertical: px(10), width: px(230) }}
    >
      {sticker.prompt ? (
        <Txt maxFontSizeMultiplier={1} numberOfLines={3} style={{ fontSize: px(15), lineHeight: px(20), fontWeight: "700", color: colors.fg, textAlign: "center" }}>
          {sticker.prompt}
        </Txt>
      ) : null}
      <View
        onLayout={onLayout}
        {...pan.panHandlers}
        accessibilityRole="adjustable"
        accessibilityLabel={t("{emoji} のスライダー", { emoji: sticker.emoji })}
        accessibilityValue={{ min: 0, max: 100, now: at }}
        style={{ marginTop: px(10), height: px(36), justifyContent: "center" }}
      >
        <View pointerEvents="none" style={{ height: px(8), borderRadius: px(4), backgroundColor: colors.chip, overflow: "hidden" }}>
          <View style={{ width: `${at}%`, height: "100%", backgroundColor: colors.accent }} />
        </View>
        {answered && average != null ? (
          <View pointerEvents="none" style={{ position: "absolute", left: `${average}%`, width: px(4), height: px(16), marginLeft: -px(2), borderRadius: px(2), backgroundColor: colors.sub }} />
        ) : null}
        <View pointerEvents="none" style={{ position: "absolute", left: width ? (at / 100) * width - px(15) : 0, top: px(2) }}>
          <Txt maxFontSizeMultiplier={1} style={{ fontSize: px(drag !== null ? 30 : 26), lineHeight: px(32) }}>
            {sticker.emoji}
          </Txt>
          {burst > 0
            ? BURST.map((b, i) => (
                <BurstEmoji key={`${burst}-${i}`} emoji={sticker.emoji} dx={px(b.dx)} dy={px(b.dy)} size={px(22)} />
              ))
            : null}
        </View>
      </View>
      {answered ? (
        <Txt maxFontSizeMultiplier={1} style={{ fontSize: px(12), lineHeight: px(16), color: colors.sub, textAlign: "center", marginTop: px(2) }}>
          {average != null ? t("みんなの平均 {n}", { n: average }) : t("答えました")}
        </Txt>
      ) : (
        <Txt maxFontSizeMultiplier={1} style={{ fontSize: px(12), lineHeight: px(16), color: colors.sub, textAlign: "center", marginTop: px(2) }}>
          {t("引いて離すと答えます")}
        </Txt>
      )}
    </View>
  );
}

function BurstEmoji({ emoji, dx, dy, size }: { emoji: string; dx: number; dy: number; size: number }) {
  const [on, setOn] = useState(true);
  if (!on) return null;
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: dx, top: dy }}>
      <FxOnce kind="float" onDone={() => setOn(false)}>
        <Txt maxFontSizeMultiplier={1} style={{ fontSize: size, lineHeight: size + 6 }}>
          {emoji}
        </Txt>
      </FxOnce>
    </View>
  );
}

/** 質問のステッカーに答える箱（Kemuri の上に重ねる。打っているあいだ Kemuri は止まる） */
export function QuestionBox({ story, sticker, bottom, onClose }: { story: Story; sticker: Extract<StorySticker, { type: "question" }>; bottom: number; onClose: () => void }) {
  const { colors } = useTheme();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    if (stopIfSecret(body)) return;
    setSending(true);
    try {
      await answerSticker(story, sticker, body);
      feedback.sent();
      Keyboard.dismiss();
      onClose();
    } catch (e) {
      feedback.error();
      Alert.alert(t("送れませんでした"), e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };
  return (
    <View className="absolute inset-0 justify-center px-[20px]" style={{ backgroundColor: "rgba(0,0,0,0.55)", paddingBottom: bottom }}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("答えるのをやめる")} onPress={onClose} className="absolute inset-0" />
      <View className="rounded-[20px] bg-panel p-[16px]" style={{ gap: 12 }}>
        <Txt className="text-center text-[16px] font-bold leading-[22px]" style={{ color: colors.fg }}>
          {sticker.prompt}
        </Txt>
        <TextInput
          autoFocus
          value={text}
          onChangeText={setText}
          maxLength={500}
          multiline
          placeholder={t("答えを書く")}
          placeholderTextColor={colors.sub}
          accessibilityLabel={t("質問の答え")}
          underlineColorAndroid="transparent"
          maxFontSizeMultiplier={1.4}
          className="min-h-[80px] rounded-[14px] bg-chip px-[12px] py-[10px] text-[15px]"
          style={{ color: colors.fg, textAlignVertical: "top", outlineStyle: "none" } as object}
        />
        <View className="flex-row gap-[10px]">
          <Pressable accessibilityRole="button" accessibilityLabel={t("やめる")} onPress={onClose} className="h-[44px] flex-1 items-center justify-center rounded-full bg-chip">
            <Txt className="text-[14px] font-bold">{t("やめる")}</Txt>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("答えを送る")}
            disabled={!text.trim() || sending}
            onPress={() => void send()}
            className="h-[44px] flex-1 items-center justify-center rounded-full bg-accent"
            style={{ opacity: !text.trim() || sending ? 0.5 : 1 }}
          >
            <Txt tone="panel" className="text-[14px] font-bold">
              {sending ? t("送っています…") : t("送る")}
            </Txt>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
