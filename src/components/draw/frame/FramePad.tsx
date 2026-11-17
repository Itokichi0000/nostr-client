// 写真フレームとステッカー（全画面）。選んだ写真に、枠（白ふち・フィルム・手描き・ポップ）とステッカー（絵文字・のろしスタンプ・
// 自分のスタンプ）を重ねて、1 枚の画像にして呼んだ側に渡す（添付に足す・置くのは呼んだ側の道筋）。
// ステッカーは、置く・指で動かす・大きさを変える・消す。写真は切らない（枠のぶんだけ、まわりに紙を広げる）。
// 書き出しは落書きリプライと同じ道：iPhone・Android は画面の SVG をそのまま（toDataURL）、Web 版は canvas（exportFrame.web.ts）。
// 選んでいるステッカーの点線は、書き出す SVG とは別の SVG に描く（絵に入らないように）
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Image } from "expo-image";
import Svg, { Image as SvgImage, Path, Rect, Text as SvgText } from "react-native-svg";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { isMediaUrl } from "@/lib/mediaUrl";
import { useOverlayOpen } from "@/lib/overlay";
import type { PickedMedia } from "@/lib/upload";
import { useMyLists } from "@/nostr/lists";
import { CHARACTER_STAMPS, MOJI_STAMPS, stampName } from "@/nostr/stamps";
import { ThemeScope, useTheme } from "@/theme/ThemeProvider";
import { CARD_FONT } from "../InkLayers";
import { EXPORT_PX } from "../ink";
import { exportFrame } from "./exportFrame";
import {
  emojiBaseline,
  emojiFont,
  hitSticker,
  layoutFrame,
  MAX_STICKERS,
  PHOTO_FRAMES,
  placeSticker,
  refitStickers,
  scaleSticker,
  STICKER_EMOJIS,
  STICKER_START,
  stickerBox,
  type FrameId,
  type FrameShape,
  type Sticker,
} from "./frames";
import { loadPickedImage, loadStickerImage, releasePickedImage, releaseStickerImage, type LoadedImage } from "./loadPicked";

const svgFont = Platform.OS === "web" ? CARD_FONT : undefined;

const Shapes = memo(function Shapes({ shapes }: { shapes: FrameShape[] }) {
  return (
    <>
      {shapes.map((s, i) => (
        <Path key={i} d={s.d} fill={s.fill ?? "none"} fillRule={s.evenodd ? "evenodd" : "nonzero"} stroke={s.stroke} strokeWidth={s.sw} strokeLinejoin="round" strokeLinecap="round" />
      ))}
    </>
  );
});

/** 写真（置く場所いっぱいに。縦横比が少し違うときは、はみ出すところを切る） */
const Photo = memo(function Photo({ uri, x, y, w, h }: { uri: string; x: number; y: number; w: number; h: number }) {
  return <SvgImage href={uri} x={x} y={y} width={w} height={h} preserveAspectRatio="xMidYMid slice" />;
});

const StickerMark = memo(function StickerMark({ s }: { s: Sticker }) {
  if (s.kind === "emoji")
    return (
      <SvgText x={s.x} y={emojiBaseline(s)} fontSize={emojiFont(s)} fontFamily={svgFont} textAnchor="middle" fill="#000000">
        {s.text}
      </SvgText>
    );
  const b = stickerBox(s);
  return <SvgImage href={s.uri} x={b.x} y={b.y} width={b.w} height={b.h} preserveAspectRatio="xMidYMid meet" />;
});

type Props = {
  /** かざる写真（null なら閉じている） */
  photo: PickedMedia | null;
  onClose: () => void;
  /** できた絵（PNG）を渡す。添付に足すのは呼ぶ側 */
  onDone: (media: PickedMedia) => void;
};

export function FramePad({ photo, onClose, onDone }: Props) {
  return (
    <Modal visible={!!photo} animationType="slide" onRequestClose={onClose}>
      {photo ? (
        <ThemeScope>
          <Pad photo={photo} onClose={onClose} onDone={onDone} />
        </ThemeScope>
      ) : null}
    </Modal>
  );
}

type Tab = "emoji" | "noroshi" | "mine";

const TABS: { id: Tab; label: string }[] = [
  { id: "emoji", label: "絵文字" }, // i18n-ignore
  { id: "noroshi", label: "のろしスタンプ" }, // i18n-ignore
  { id: "mine", label: "自分のスタンプ" }, // i18n-ignore
];

/** のろしスタンプ（けむりのキャラクターを先に。文字スタンプは少しだけ） */
const NOROSHI = [...CHARACTER_STAMPS, ...MOJI_STAMPS.slice(0, 8)];

function Pad({ photo, onClose, onDone }: { photo: PickedMedia; onClose: () => void; onDone: (media: PickedMedia) => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // 開いているあいだ、Esc で下の画面まで戻らないように
  useOverlayOpen(true);
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [frame, setFrame] = useState<FrameId>("white");
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("emoji");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allEmojis = useMyLists((s) => s.emojis);
  // 自分の絵文字リストの画像（https だけ）
  const customEmojis = useMemo(() => allEmojis.filter((e) => isMediaUrl(e.url)), [allEmojis]);
  const svgRef = useRef<Svg>(null);
  const seq = useRef(0);

  // 写真を取り込む（長い辺を 1080 までに縮めた、端末の中の写し）。閉じるときに手放す
  useEffect(() => {
    let alive = true;
    let got: LoadedImage | null = null;
    loadPickedImage(photo)
      .then((img) => {
        got = img;
        if (alive) setImage(img);
        else releasePickedImage(img);
      })
      .catch((e: unknown) => {
        if (alive) setFailed(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
      releasePickedImage(got);
    };
  }, [photo]);
  // 閉じるとき、取り込んだステッカーの画像を手放す
  const stickersRef = useRef(stickers);
  useEffect(() => {
    stickersRef.current = stickers;
  }, [stickers]);
  useEffect(
    () => () => {
      for (const s of stickersRef.current) if (s.kind === "image") releaseStickerImage(s.uri);
    },
    [],
  );

  const layout = useMemo(() => (image ? layoutFrame(frame, image.width, image.height) : null), [frame, image]);
  const sheet = layout?.sheet ?? { w: 1000, h: 1000 };
  // 紙の大きさ（画面に出す px）。道具の段のぶんをあけて、画面に収める
  const scale = Math.min((width - 24) / sheet.w, (height - insets.top - insets.bottom - 320) / sheet.h, 620 / Math.max(sheet.w, sheet.h));
  const dispW = Math.max(120, Math.floor(sheet.w * scale));
  const dispH = Math.max(120, Math.floor(sheet.h * scale));

  const chooseFrame = (next: FrameId) => {
    if (next === frame || !image) return;
    feedback.tap();
    // 紙の大きさが変わるので、ステッカーを同じ割合の場所へ移す
    const to = layoutFrame(next, image.width, image.height).sheet;
    setStickers((list) => refitStickers(list, sheet, to));
    setFrame(next);
  };

  /** ステッカーを紙の真ん中あたりに置く（続けて置いても重なりきらないように、少しずつずらす） */
  const full = () => {
    if (stickers.length < MAX_STICKERS) return false;
    feedback.error();
    setError(t("ステッカーは {n} 個までです", { n: MAX_STICKERS }));
    return true;
  };
  const drop = (make: (id: number, at: { x: number; y: number; size: number }) => Sticker): boolean => {
    if (!layout || full()) return false;
    const id = ++seq.current;
    const shift = ((id - 1) % 5) * 46 - 92;
    const size = Math.round(Math.min(sheet.w, sheet.h) * STICKER_START);
    setStickers((list) => [...list, make(id, { x: sheet.w / 2 + shift, y: sheet.h / 2 + shift * 0.6, size })]);
    setSelected(id);
    setError(null);
    feedback.pop(true);
    return true;
  };
  const addEmoji = (text: string) => void drop((id, at) => ({ id, kind: "emoji", text, ...at }));
  const addImage = async (url: string, ratio?: number) => {
    if (adding || full()) return;
    setAdding(true);
    try {
      const img = await loadStickerImage(url, ratio);
      if (!drop((id, at) => ({ id, kind: "image", uri: img.uri, ratio: img.ratio, ...at }))) releaseStickerImage(img.uri);
    } catch {
      feedback.error();
      // Web 版：中身を読ませないサーバー（CORS）の画像は、書き出す絵に重ねられない
      setError(Platform.OS === "web" ? t("このスタンプは読み込めませんでした（置いてあるサーバーが、ほかのサイトから読むことを許していません）") : t("このスタンプは読み込めませんでした"));
    } finally {
      setAdding(false);
    }
  };

  const current = stickers.find((s) => s.id === selected) ?? null;
  const resize = (factor: number) => {
    if (!current) return;
    feedback.tap();
    setStickers((list) => list.map((s) => (s.id === current.id ? scaleSticker(s, factor) : s)));
  };
  const remove = () => {
    if (!current) return;
    feedback.pop(false);
    if (current.kind === "image" && !stickers.some((s) => s.id !== current.id && s.kind === "image" && s.uri === current.uri)) releaseStickerImage(current.uri);
    setStickers((list) => list.filter((s) => s.id !== current.id));
    setSelected(null);
  };

  // 手の動き：ステッカーの上で始めたら、それを選んで動かす。何もないところを押したら、選ぶのをやめる。
  // 動かしているあいだは、1 フレームに 1 回だけ描き直す
  const hand = useRef({ stickers, dispW, sheet });
  useEffect(() => {
    hand.current = { stickers, dispW, sheet };
  });
  // 動かしている途中のステッカー（つかんだところとのずれ）・次に置く場所・描き直しの予約
  const move = useRef<{ drag: { id: number; dx: number; dy: number } | null; next: { x: number; y: number } | null; frame: ReturnType<typeof requestAnimationFrame> | null }>({ drag: null, next: null, frame: null });
  const pan = useMemo(() => {
    const at = (e: { nativeEvent: { locationX?: number; locationY?: number } }) => {
      const k = hand.current.sheet.w / hand.current.dispW;
      return [(e.nativeEvent.locationX ?? 0) * k, (e.nativeEvent.locationY ?? 0) * k] as const;
    };
    const apply = () => {
      move.current.frame = null;
      const d = move.current.drag;
      const to = move.current.next;
      if (!d || !to) return;
      const sh = hand.current.sheet;
      setStickers((list) => list.map((s) => (s.id === d.id ? placeSticker(s, to.x, to.y, sh) : s)));
    };
    const finish = () => {
      if (move.current.frame !== null) {
        cancelAnimationFrame(move.current.frame);
        apply();
      }
      move.current.drag = null;
      move.current.next = null;
    };
    // 手の動きのときだけ hand を読む（描くときには読まない）
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const [x, y] = at(e);
        const hit = hitSticker(hand.current.stickers, x, y);
        move.current.drag = hit ? { id: hit.id, dx: x - hit.x, dy: y - hit.y } : null;
        move.current.next = null;
        setSelected(hit ? hit.id : null);
        if (hit) feedback.tap();
      },
      onPanResponderMove: (e) => {
        const drag = move.current.drag;
        if (!drag) return;
        const [x, y] = at(e);
        move.current.next = { x: x - drag.dx, y: y - drag.dy };
        if (move.current.frame === null) move.current.frame = requestAnimationFrame(apply);
      },
      onPanResponderRelease: finish,
      onPanResponderTerminate: finish,
    });
  }, []);

  const done = async () => {
    if (busy || !layout || !image) return;
    setBusy(true);
    setError(null);
    try {
      const media = await exportFrame(svgRef.current, { layout, image, stickers, long: EXPORT_PX });
      feedback.press();
      onDone(media);
    } catch (e) {
      feedback.error();
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const box = current ? stickerBox(current) : null;

  return (
    // Web 版：動かしているあいだに、まわりの文字が選ばれないように
    <View className="flex-1 bg-page" style={[{ paddingTop: insets.top, paddingBottom: insets.bottom }, Platform.OS === "web" ? ({ userSelect: "none" } as object) : null]}>
      <View className="h-[52px] flex-row items-center gap-[8px] px-[12px]">
        <Pressable accessibilityRole="button" accessibilityLabel={t("写真のかざりを閉じる")} hitSlop={8} onPress={() => (busy ? undefined : onClose())} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip">
          <Icon name="close" size={18} tone="fg" />
        </Pressable>
        <Txt round className="flex-1 text-[17px]" numberOfLines={1}>
          {t("写真をかざる")}
        </Txt>
        {layout ? <Button label={busy ? t("書き出しています…") : t("この写真を添付する")} icon="image-plus" variant="primary" size="sm" disabled={busy} onPress={() => void done()} /> : null}
      </View>

      {failed ? (
        <View className="flex-1 items-center justify-center gap-[12px] px-[20px]">
          <Txt tone="hot" className="text-center text-[13.5px]">
            {failed}
          </Txt>
          <Button label={t("閉じる")} onPress={onClose} />
        </View>
      ) : !layout || !image ? (
        <View className="flex-1 items-center justify-center gap-[10px]">
          <ActivityIndicator color={colors.accent} />
          <Txt tone="sub" className="text-[13px]">
            {t("画像を読み込んでいます…")}
          </Txt>
        </View>
      ) : (
        <>
          <View className="flex-1 items-center justify-center px-[12px]">
            <View className="overflow-hidden rounded-[12px] border border-line" style={{ width: dispW, height: dispH }}>
              {/* 書き出す絵（iPhone・Android は、この SVG をそのまま PNG にする） */}
              <View style={{ width: dispW, height: dispH }}>
                <Svg ref={svgRef} width={dispW} height={dispH} viewBox={`0 0 ${sheet.w} ${sheet.h}`}>
                  <Shapes shapes={layout.under} />
                  <Photo uri={image.uri} x={layout.photo.x} y={layout.photo.y} w={layout.photo.w} h={layout.photo.h} />
                  <Shapes shapes={layout.over} />
                  {stickers.map((s) => (
                    <StickerMark key={s.id} s={s} />
                  ))}
                </Svg>
              </View>
              {/* 選んでいるステッカーの点線（絵には入らない） */}
              {box ? (
                <Svg width={dispW} height={dispH} viewBox={`0 0 ${sheet.w} ${sheet.h}`} style={StyleSheet.absoluteFill} pointerEvents="none">
                  <Rect x={box.x - 8} y={box.y - 8} width={box.w + 16} height={box.h + 16} rx={14} ry={14} fill="none" stroke="#ffffff" strokeWidth={7} />
                  <Rect x={box.x - 8} y={box.y - 8} width={box.w + 16} height={box.h + 16} rx={14} ry={14} fill="none" stroke={colors.accent} strokeWidth={4} strokeDasharray="16 12" />
                </Svg>
              ) : null}
              <View
                {...pan.panHandlers}
                style={[StyleSheet.absoluteFill, Platform.OS === "web" ? ({ touchAction: "none", userSelect: "none" } as object) : null]}
                accessibilityLabel={t("かざる写真。ステッカーは指やマウスで動かせます")}
                testID={`frame-paper-${frame}`}
              />
            </View>
            {error ? (
              <Txt tone="hot" className="pt-[8px] text-center text-[12.5px]" accessibilityLiveRegion="polite">
                {error}
              </Txt>
            ) : null}
          </View>

          {/* 枠 */}
          <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingTop: 10 }} accessibilityRole="radiogroup" accessibilityLabel={t("枠")}>
            {PHOTO_FRAMES.map((f) => {
              const on = frame === f.id;
              return (
                <Pressable
                  key={f.id}
                  accessibilityRole="radio"
                  accessibilityLabel={t("枠：{name}", { name: t(f.label) })}
                  accessibilityState={{ checked: on }}
                  aria-checked={on}
                  hitSlop={4}
                  onPress={() => chooseFrame(f.id)}
                  className={`h-[34px] items-center justify-center rounded-full px-[13px] ${on ? "bg-accent" : "bg-chip"}`}
                >
                  <Txt tone={on ? "panel" : "fg"} className="text-[12.5px] font-bold">
                    {t(f.label)}
                  </Txt>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* 選んだステッカーの大きさ・消す */}
          <View className="flex-row items-center justify-center gap-[6px] px-[12px] pt-[10px]">
            <Txt tone="sub" className="text-[12px]">
              {current ? t("選んだステッカー") : stickers.length > 0 ? t("ステッカーを押すと選べます") : t("下からステッカーを選ぶと、写真に置けます")}
            </Txt>
            {current ? (
              <>
                <Pressable accessibilityRole="button" accessibilityLabel={t("ステッカーを小さく")} hitSlop={4} onPress={() => resize(0.85)} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip">
                  <Icon name="minus" size={17} tone="fg" />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={t("ステッカーを大きく")} hitSlop={4} onPress={() => resize(1 / 0.85)} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip">
                  <Icon name="plus" size={17} tone="fg" />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={t("ステッカーを消す")} hitSlop={4} onPress={remove} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip">
                  <Icon name="trash" size={17} tone="hot" />
                </Pressable>
              </>
            ) : null}
          </View>

          {/* ステッカーの種類と、その並び */}
          <View className="flex-row justify-center gap-[6px] px-[12px] pt-[10px]" accessibilityRole="radiogroup" accessibilityLabel={t("ステッカーの種類")}>
            {TABS.map((tb) => {
              const on = tab === tb.id;
              return (
                <Pressable
                  key={tb.id}
                  accessibilityRole="radio"
                  accessibilityLabel={t("ステッカーの種類：{name}", { name: t(tb.label) })}
                  accessibilityState={{ checked: on }}
                  aria-checked={on}
                  hitSlop={4}
                  onPress={() => {
                    feedback.tap();
                    setTab(tb.id);
                  }}
                  className={`h-[30px] items-center justify-center rounded-full px-[11px] ${on ? "bg-soft" : "bg-chip"}`}
                >
                  <Txt tone={on ? "accent" : "fg"} className="text-[12px] font-bold">
                    {t(tb.label)}
                  </Txt>
                </Pressable>
              );
            })}
          </View>
          <ScrollView
            horizontal
            scrollsToTop={false}
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, flexShrink: 0, minHeight: 66 }}
            contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12, alignItems: "center" }}
            accessibilityLabel={t("ステッカー")}
          >
            {tab === "emoji" ? (
              STICKER_EMOJIS.map((e) => (
                <Pressable key={e} accessibilityRole="button" accessibilityLabel={t("ステッカー {name} を置く", { name: e })} onPress={() => addEmoji(e)} className="h-[46px] w-[46px] items-center justify-center rounded-[13px] bg-chip">
                  <Txt className="text-[25px]" maxFontSizeMultiplier={1}>
                    {e}
                  </Txt>
                </Pressable>
              ))
            ) : tab === "noroshi" ? (
              NOROSHI.map((s) => (
                <Pressable key={s.id} accessibilityRole="button" accessibilityLabel={t("ステッカー {name} を置く", { name: stampName(s) })} onPress={() => void addImage(s.uri, 1)} className="h-[46px] w-[46px] items-center justify-center rounded-[13px] bg-chip">
                  <Image source={{ uri: s.uri }} style={{ width: 38, height: 38 }} contentFit="contain" transition={0} />
                </Pressable>
              ))
            ) : customEmojis.length === 0 ? (
              <Txt tone="sub" className="text-[12.5px]">
                {t("自分のスタンプは、まだありません（メニューの「スタンプ」から足せます）")}
              </Txt>
            ) : (
              customEmojis.slice(0, 60).map((e) => (
                <Pressable
                  key={e.shortcode}
                  accessibilityRole="button"
                  accessibilityLabel={t("ステッカー {name} を置く", { name: `:${e.shortcode}:` })}
                  disabled={adding}
                  onPress={() => void addImage(e.url)}
                  className="h-[46px] w-[46px] items-center justify-center rounded-[13px] bg-chip"
                  style={{ opacity: adding ? 0.5 : 1 }}
                >
                  <Image source={{ uri: e.url }} style={{ width: 38, height: 38 }} contentFit="contain" transition={0} />
                </Pressable>
              ))
            )}
          </ScrollView>
        </>
      )}
    </View>
  );
}
