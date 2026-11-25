import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Modal, PanResponder, Platform, Pressable, ScrollView, useWindowDimensions, View, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { useWindowInsets } from "@/hooks/useWindowInsets";
import { useWebKeys } from "@/hooks/useWebKeys";
import { feedback } from "@/lib/feedback";
import { armedAt, claims, commits, exitDuration, springVelocity } from "@/lib/gesturePhysics";
import { createTapGate, DOUBLE_TAP_MS } from "@/lib/tapGesture";
import { openUrl } from "@/lib/openUrl";
import { useOverlayOpen } from "@/lib/overlay";
import type { ImageMeta } from "@/lib/content";
import { canShareFile, shareFile, shareText } from "@/lib/share";
import { ThemeScope } from "@/theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { SPRING } from "../motionTokens";
import { Txt } from "../Txt";
import { imageFade, markImageShown } from "@/lib/imageFade";
import { TapToLoad, useTapToLoad } from "@/components/media/TapToLoad";
import { onMemoryPressure } from "@/lib/memoryTrim";
// 細かい動き：画像の予備の URL・全画面で上下のボタンを隠す・説明（ALT）・画像をコピー・小さな画像からそのまま広げる
import { bestImageUrl, useImageCandidates } from "@/lib/imageFallback";
import { canCopyImage, copyImage } from "@/lib/clipboardImage";
import * as Clipboard from "expo-clipboard";
import { toast } from "../overlay/Toast";
import { useCanSign } from "@/nostr/account";
// 写真をダブルタップでいいね（Instagram・Threads と同じ）
import { HeartLayer, useDoubleTapLike } from "./doubleTapLike";
import { LikeTarget } from "./likeTarget";
// 落書きの描き順の再生（docs/doodle.md）
import { DoodleReplay } from "@/components/draw/DoodleReplay";
import { DoodleSource } from "./doodleSource";
import { t } from "@/i18n";

/** 小さな画像の、画面の中の位置（全画面をそこから広げる） */
export type FromRect = { x: number; y: number; width: number; height: number };

export type Img = { url: string; meta?: ImageMeta };

/** 一度わかった縦横比を覚えておく（一覧で行が使い回されても高さがぶれないように）。新しく覚えたものから MAX_RATIOS 件 */
const ratios = new Map<string, number>();
/** 読み込めなかった画像（行が使い回されても、大きな空の枠を出し直さないように）。新しいものから MAX_FAILED 件 */
const failedUrls = new Set<string>();
/** 一日じゅう使っても増え続けないように（前は上限がなかった） */
const MAX_RATIOS = 3000;
const MAX_FAILED = 500;

function setRatio(url: string, r: number) {
  ratios.delete(url);
  ratios.set(url, r);
  if (ratios.size > MAX_RATIOS) ratios.delete(ratios.keys().next().value as string);
}

function markFailed(url: string) {
  failedUrls.add(url);
  if (failedUrls.size > MAX_FAILED) failedUrls.delete(failedUrls.values().next().value as string);
}

/** 先に読んでおく・大きさを調べている画像（同じものを何度も読まない） */
const warmed = new Set<string>();
const MAX_WARMED = 500;

function markWarmed(url: string): boolean {
  if (warmed.has(url) || failedUrls.has(url)) return false;
  warmed.add(url);
  if (warmed.size > MAX_WARMED) warmed.delete(warmed.values().next().value as string);
  return true;
}

// メモリが足りないときは、覚えている縦横比を減らす（大きさのわかる画像は、また読めばわかる）
onMemoryPressure((level) => {
  const keep = level === "hard" ? 300 : 1500;
  while (ratios.size > keep) ratios.delete(ratios.keys().next().value as string);
  // 先に読んだ印は、メモリが本当に足りないときだけ消す（消すと、スクロールでまた同じ画像を読み直す）
  if (level === "hard") warmed.clear();
  // 画面に出していない画像の、メモリの中の写しも捨てる（iPhone・Android。ディスクのキャッシュは残る）
  if (level === "hard") Image.clearMemoryCache().catch(() => {});
});

/**
 * 次に出てくる行の画像を先に読んでおく（Amethyst も、画面の少し先の画像を先に読む：PrefetchFeedMedia.kt）。
 * measure：大きさ（縦横比）も先に調べる。大きさのタグ（imeta の dim）がない画像は、読み終わるまで 16:9 の枠で出し、
 * 読めてから高さが変わって行が跳ねていた。先に調べておけば、はじめから正しい高さで出る
 */
export function warmImages(images: Img[], measure: boolean) {
  const plain: string[] = [];
  for (const img of images) {
    if (!/^https?:\/\//i.test(img.url) || !markWarmed(img.url)) continue;
    if (!measure || knownRatio(img)) {
      plain.push(img.url);
      continue;
    }
    learnRatio(img.url);
  }
  // 端末のディスクにだけ読んでおく。"memory-disk" にすると、iPhone は元の大きさのまま展開した写真をメモリに置き
  // （1200 万画素なら 1 枚 48MB）、画面の <Image>（cachePolicy は disk）はその写しを使わないので、
  // スクロールするほどメモリが増えて iOS にアプリを落とされていた
  if (plain.length > 0) Image.prefetch(plain, "disk").catch(() => {});
}

function learnRatio(url: string) {
  if (Platform.OS === "web") {
    // ブラウザの画像として読む（fetch で読むと、ほかのサイトの画像は CORS で読めない）。読んだものはブラウザが覚えている
    if (typeof window === "undefined" || typeof window.Image !== "function") return;
    const el = new window.Image();
    el.decoding = "async";
    el.onload = () => {
      if (el.naturalWidth > 0 && el.naturalHeight > 0) setRatio(url, el.naturalWidth / el.naturalHeight);
    };
    el.src = url;
    return;
  }
  // 小さく読んで大きさだけを知る（元の画像は expo-image のキャッシュに入るので、行が出るときはすぐ出る）
  Image.loadAsync(url, { maxWidth: 64 })
    .then((ref) => {
      if (ref.width > 0 && ref.height > 0) setRatio(url, ref.width / ref.height);
      ref.release?.();
    })
    .catch(() => {});
}
const DEFAULT_RATIO = 16 / 9;
/** 縦長の画像はこれより縦に伸ばさない（一覧が画像で埋まらないように。4:5 までは全体を見せる） */
const MIN_RATIO = 0.8;
const MAX_RATIO = 2.4;

function knownRatio(img: Img): number | undefined {
  const cached = ratios.get(img.url);
  if (cached) return cached;
  const { width, height } = img.meta ?? {};
  return width && height ? width / height : undefined;
}

/** URL の最後のファイル名。壊れた %XX（他人が書いた URL）でも落ちないように、読めなければそのまま */
const fileName = (url: string) => {
  const name = (url.split("/").pop()?.split("?")[0] ?? "").slice(0, 200) || "image";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

/** Web 版：写真をダブルクリックしても、まわりの文字を選ばない */
const NO_SELECT = (Platform.OS === "web" ? { userSelect: "none" } : {}) as ViewStyle;

function Tile({
  img,
  ratio,
  onPress,
  onRatio,
  overlay,
  label,
  compact,
}: {
  img: Img;
  ratio: number;
  /** 押したときの、この画像の画面の中の位置（全画面をそこから広げる） */
  onPress: (from?: FromRect) => void;
  onRatio?: (r: number) => void;
  overlay?: string;
  label: string;
  /** 読み込めなかったら小さな行にする（1 枚だけのとき） */
  compact?: boolean;
}) {
  // 読めなかったら、予備の URL（imeta の fallback・自分の Blossom サーバー）を順に試す
  const src = useImageCandidates(img.url, img.meta);
  const [failedBefore] = useState(() => failedUrls.has(img.url) && src.uri === img.url);
  const failed = failedBefore || src.uri === null;
  useEffect(() => {
    if (src.uri === null) markFailed(img.url);
  }, [src.uri, img.url]);
  const box = useRef<View>(null);
  // 投稿の写真なら、ダブルタップでいいね（1 回の押しは、2 回目を待ってから大きく開く）。署名できないときは待たずに開く
  const target = useContext(LikeTarget);
  const canSign = useCanSign();
  const size = useRef({ width: 0, height: 0 });
  const real = knownRatio(img);
  const earlyResize = !!compact && real !== undefined && Math.abs(real - ratio) / ratio < 0.08;
  const press = () => {
    const el = box.current;
    if (!el?.measureInWindow) return onPress();
    el.measureInWindow((x, y, width, height) => onPress(width > 0 && height > 0 ? { x, y, width, height } : undefined));
  };
  const double = useDoubleTapLike(canSign && !failed ? target : null, press);
  // 落書き（docs/doodle.md）：この画像の描き順を投稿が指していれば、「描くところを見る」を出す。押すと、画像の上で描いた順に再生する
  const doodles = useContext(DoodleSource);
  const doodle = !failed && !overlay && img.meta?.x ? doodles?.refs.find((r) => r.x === img.meta?.x) : undefined;
  const [replaying, setReplaying] = useState(false);
  const endReplay = useCallback(() => setReplaying(false), []);
  if (failed && compact) {
    // 1 枚だけの画像が読めないときは、小さな行にしてブラウザで開けるようにする
    return (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={t("画像を読み込めませんでした。ブラウザで開く")}
        onPress={() => openUrl(img.url)}
        className="h-[44px] flex-1 flex-row items-center gap-[8px] rounded-[12px] bg-chip px-[12px]"
      >
        <Icon name="image" size={16} tone="sub" />
        <Txt tone="sub" className="flex-1 text-[12px]" numberOfLines={1}>
          {t("画像を読み込めませんでした")} · {fileName(img.url)}
        </Txt>
        <Icon name="external" size={16} tone="sub" />
      </Pressable>
    );
  }
  return (
    <Pressable
      ref={box}
      accessibilityRole="imagebutton"
      accessibilityLabel={img.meta?.alt ? t("画像：{alt}。{label}", { alt: img.meta.alt, label }) : label}
      onPressIn={failed ? undefined : double.onPressIn}
      onPress={(e) => (failed ? openUrl(img.url) : double.onPress(e, box.current, size.current))}
      onLayout={target ? (e) => (size.current = e.nativeEvent.layout) : undefined}
      className="items-center justify-center overflow-hidden rounded-[12px] bg-chip"
      // Web 版：ダブルクリックで、まわりの文字が選ばれないように
      style={{ aspectRatio: ratio, flex: 1, ...NO_SELECT }}
    >
      {failed ? (
        <Txt tone="sub" className="px-[8px] text-center text-[12px]" numberOfLines={2}>
          {t("画像を読み込めませんでした")}{"\n"}
          {fileName(img.url)}
        </Txt>
      ) : (
        <Image
          source={src.uri}
          placeholder={img.meta?.blurhash ? { blurhash: img.meta.blurhash } : undefined}
          style={{ width: "100%", height: "100%" }}
          contentFit="cover"
          // もう見た写真は、溶かさずにそのまま出す（戻ってきた行でちらつかない。lib/imageFade.ts）
          transition={imageFade(src.uri)}
          recyclingKey={src.uri}
          // iPhone：枠の大きさで読む（元の大きさで展開してから縮めると、大きな写真 1 枚で数十 MB をいったん使う）。
          // 枠と写真の縦横比がほぼ同じ 1 枚のときだけ（違うと cover で引き伸ばしてぼやける）
          enforceEarlyResizing={earlyResize}
          onLoad={(e) => {
            src.onLoad();
            markImageShown(src.uri);
            const { width, height } = e.source;
            if (width > 0 && height > 0) {
              const r = width / height;
              const before = knownRatio(img);
              setRatio(img.url, r);
              // 前から同じ縦横比とわかっていたら、描き直さない（行が使い回されて読み直すたびに、投稿ごと描き直していた）
              if (before === undefined || Math.abs(before - r) > 0.001) onRatio?.(r);
            }
          }}
          onError={src.onError}
        />
      )}
      {overlay ? (
        <View className="absolute inset-0 items-center justify-center" style={{ backgroundColor: "rgba(0,0,0,0.55)" }}>
          {/* 暗い幕の上なので、どのテーマでも白い文字にする */}
          <Txt round className="text-[32px]" style={{ color: "#ffffff" }}>
            {overlay}
          </Txt>
        </View>
      ) : null}
      <HeartLayer hearts={double.hearts} onDone={double.remove} />
      {doodle && doodles && replaying ? <DoodleReplay doodle={doodle} author={doodles.author} onEnd={endReplay} /> : null}
      {doodle && !replaying ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("描くところを見る")}
          hitSlop={6}
          onPress={() => {
            feedback.tap();
            setReplaying(true);
          }}
          className="absolute bottom-[8px] left-[8px] h-[30px] flex-row items-center gap-[4px] rounded-full px-[10px]"
          // 画像の上なので、どのテーマでも暗い地に白い文字
          style={{ backgroundColor: "rgba(0,0,0,0.62)" }}
        >
          <Icon name="play" size={13} color="#ffffff" />
          <Txt className="text-[11.5px] font-bold" style={{ color: "#ffffff" }} maxFontSizeMultiplier={1.2}>
            {t("描くところ")}
          </Txt>
        </Pressable>
      ) : null}
    </Pressable>
  );
}

/** 投稿内の画像。1 枚なら縦横比どおり、2 枚以上は 2 列のマス目。タップで全体表示 */
export function Gallery({ images }: { images: Img[] }) {
  const [viewer, setViewer] = useState<{ index: number; from?: FromRect } | null>(null);
  const [, setTick] = useState(0);
  const open = (index: number, from?: FromRect) => setViewer({ index, from });
  // 設定「画像を押すまで読まない」：押すまでは灰色の枠（components/media/TapToLoad.tsx）
  const lazy = useTapToLoad(images.map((i) => i.url), "image");
  if (lazy.blocked) return <TapToLoad kind="image" count={images.length} ratio={images.length === 1 ? knownRatio(images[0]) : undefined} onPress={lazy.reveal} />;

  let body;
  if (images.length === 1) {
    const r = knownRatio(images[0]) ?? DEFAULT_RATIO;
    body = (
      <View className="flex-row">
        <Tile
          key={images[0].url}
          img={images[0]}
          ratio={Math.min(MAX_RATIO, Math.max(MIN_RATIO, r))}
          onPress={(from) => open(0, from)}
          onRatio={() => setTick((t) => t + 1)}
          label={t("画像。タップで拡大")}
          compact
        />
      </View>
    );
  } else {
    const shown = images.slice(0, 4);
    const rows: Img[][] = [];
    for (let i = 0; i < shown.length; i += 2) rows.push(shown.slice(i, i + 2));
    body = (
      <View className="gap-[4px]">
        {rows.map((row, ri) => (
          <View key={ri} className="flex-row gap-[4px]">
            {row.map((img, ci) => {
              const index = ri * 2 + ci;
              const rest = images.length - shown.length;
              return (
                <Tile
                  key={img.url + index}
                  img={img}
                  ratio={rows.length === 1 ? 1 : 4 / 3}
                  onPress={(from) => open(index, from)}
                  overlay={index === shown.length - 1 && rest > 0 ? `+${rest}` : undefined}
                  label={t("画像 {i}/{n}。タップで拡大", { i: index + 1, n: images.length })}
                />
              );
            })}
            {row.length === 1 ? <View className="flex-1" /> : null}
          </View>
        ))}
      </View>
    );
  }

  return (
    <>
      {body}
      {viewer !== null ? <ImageViewer images={images} start={viewer.index} from={viewer.from} onClose={() => setViewer(null)} /> : null}
    </>
  );
}

/** 下・上へこれだけはらうと閉じる（速くはじけば短くてもよい） */
export const DISMISS_AT = 120;
/** 離したときに閉じるか */
export function releasesDismiss(dy: number, vy: number): boolean {
  // 止まるはずの位置が境目をこえたら閉じる（短く速くはじいても閉じ、途中で逆へはじき戻したら戻る）
  return commits(dy, vy, DISMISS_AT, 32);
}
/** いまの時刻（押した知らせの中で読む） */
const nowMs = () => Date.now();
/** ダブルタップで拡大する大きさ（iPhone） */
const DOUBLE_TAP_ZOOM = 2.5;
const native = Platform.OS !== "web";

/**
 * 全画面の画像ビューア。左右にめくれて、2 本指で拡大できる。
 * 下か上へはらうと、写真が指についてきて後ろの画面が透けて見え、離すと閉じる（X・Instagram・写真アプリと同じ）。
 * iPhone ではダブルタップで、押したところを拡大・もう一度で元に戻す。拡大しているあいだは、はらっても閉じない（拡大した写真を動かす）。
 * 写真を押すと上下のボタンを隠す・出す（写真だけを見られる）。説明（ALT）があれば下に出す。
 * from（一覧の小さな画像の位置）を渡すと、その位置からふくらんで開き、閉じるときはそこへ縮む
 */
export function ImageViewer({
  images,
  start,
  onClose,
  local = false,
  from,
}: {
  images: Img[];
  start: number;
  onClose: () => void;
  /** この端末の中の画像（DM で復号したもの）。ファイル名・ブラウザで開く・共有を出さない */
  local?: boolean;
  /** 一覧の小さな画像の、画面の中の位置（そこから広げて開く） */
  from?: FromRect;
}) {
  const insets = useWindowInsets();
  const { width, height } = useWindowDimensions();
  const [index, setIndex] = useState(start);
  const current = images[index] ?? images[0];
  const pager = useRef<ScrollView>(null);
  const placed = useRef(false);
  const pageHeight = height - insets.top - insets.bottom - 84;
  // 開いているあいだ、Esc で下の画面まで戻らないように
  useOverlayOpen(true);
  const reduced = useReducedMotion();

  // 小さな画像から広げて開く：0（小さな画像の位置・大きさ）→ 1（全画面）。閉じるときは逆に縮める
  const [enter] = useState(() => new Animated.Value(from && !reduced ? 0 : 1));
  const zoomFrom = useMemo(() => {
    if (!from) return null;
    const img = images[start];
    const r = (img && knownRatio(img)) || from.width / from.height || 1;
    const fitW = Math.min(width, pageHeight * r);
    const fitH = fitW / r;
    const cx = width / 2;
    const cy = insets.top + 42 + pageHeight / 2;
    return {
      dx: from.x + from.width / 2 - cx,
      dy: from.y + from.height / 2 - cy,
      // 小さな画像の枠に、写真全体が収まる大きさから
      scale: Math.max(0.05, Math.min(1, from.width / fitW, from.height / fitH)),
    };
    // 開いたときの位置だけを使う（回転などで大きさが変わっても、作り直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!zoomFrom || reduced) return;
    Animated.timing(enter, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, [enter, zoomFrom, reduced]);

  // はらって閉じる：写真を縦に動かす量。後ろの黒い地と上下の帯は、動かすほど薄くなる
  const [drag] = useState(() => new Animated.Value(0));
  const zoomed = useRef(false);
  const closing = useRef(false);
  const armed = useRef(false);
  // はらい終えた直後の「押す」は数えない（Web 版では、マウスを離したところで押したことになる）
  const dragged = useRef(false);
  const latest = useRef({ onClose, height, reduced });
  useEffect(() => {
    latest.current = { onClose, height, reduced };
  });
  const dismiss = useMemo(
    () =>
      // 手の動きのときだけ latest・zoomed を読む（描くときには読まない）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        // 縦にはっきり動いたときだけ引き取る（横はめくる・拡大した写真は動かす）
        onMoveShouldSetPanResponderCapture: (_e, g) => !zoomed.current && !closing.current && claims(g.dy, g.dx, 12, 1.6),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          armed.current = false;
        },
        onPanResponderMove: (_e, g) => {
          drag.setValue(g.dy);
          // 閉じる境目を越えた瞬間に 1 回だけ「コトッ」（戻せば外れ、離して閉じたときは鳴らし直さない）
          const over = armedAt(armed.current, g.dy, DISMISS_AT);
          if (over !== armed.current) {
            armed.current = over;
            if (over) feedback.snap();
          }
        },
        onPanResponderRelease: (_e, g) => {
          dragged.current = true;
          setTimeout(() => (dragged.current = false), 400);
          const felt = armed.current;
          armed.current = false;
          const { onClose: close, height: h, reduced: r } = latest.current;
          if (releasesDismiss(g.dy, g.vy)) {
            closing.current = true;
            if (!felt) feedback.snap();
            if (r) return close();
            // 指の速さのまま画面の外へ抜ける
            const to = Math.sign(g.dy || 1) * h;
            Animated.timing(drag, { toValue: to, duration: exitDuration(to - g.dy, g.vy), easing: Easing.out(Easing.quad), useNativeDriver: native }).start(() => close());
            return;
          }
          // 離したときの速さを引き継いで、元の位置へ戻る
          Animated.spring(drag, { toValue: 0, ...SPRING.settle, velocity: springVelocity(g.vy), useNativeDriver: native }).start();
        },
        onPanResponderTerminate: () => {
          armed.current = false;
          dragged.current = true;
          setTimeout(() => (dragged.current = false), 400);
          Animated.spring(drag, { toValue: 0, ...SPRING.settle, useNativeDriver: native }).start();
        },
      }),
    [drag],
  );
  // Web 版：写真をマウスで引くと、ブラウザが画像のドラッグ（dragstart）を始め、react-native-web はそれを「指が離れた」として
  // はらう動きを打ち切る。画像のドラッグを止め、react-native-web にも届けない
  const stage = useRef<View>(null);
  useEffect(() => {
    if (native) return;
    const el = stage.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    const stop = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener("dragstart", stop, true);
    return () => el.removeEventListener("dragstart", stop, true);
  }, []);

  // 上下のボタン（と説明）を出しているか。写真を押すと隠す・出す
  const [chromeOn, setChromeOn] = useState(true);
  const [chromeAnim] = useState(() => new Animated.Value(1));
  useEffect(() => {
    Animated.timing(chromeAnim, { toValue: chromeOn ? 1 : 0, duration: reduced ? 0 : 160, useNativeDriver: native }).start();
  }, [chromeAnim, chromeOn, reduced]);
  const toggleChrome = () => {
    if (dragged.current) return;
    setChromeOn((on) => !on);
  };

  const fade = Animated.multiply(drag.interpolate({ inputRange: [-400, 0, 400], outputRange: [0, 1, 0], extrapolate: "clamp" }), enter);
  const chrome = Animated.multiply(
    Animated.multiply(drag.interpolate({ inputRange: [-80, 0, 80], outputRange: [0, 1, 0], extrapolate: "clamp" }), chromeAnim),
    enter.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 0, 1] }),
  );
  const shrink = drag.interpolate({ inputRange: [-400, 0, 400], outputRange: [0.85, 1, 0.85], extrapolate: "clamp" });
  const enterX = enter.interpolate({ inputRange: [0, 1], outputRange: [zoomFrom?.dx ?? 0, 0] });
  const enterY = enter.interpolate({ inputRange: [0, 1], outputRange: [zoomFrom?.dy ?? 0, 0] });
  const enterScale = enter.interpolate({ inputRange: [0, 1], outputRange: [zoomFrom?.scale ?? 1, 1] });

  /** 閉じる（✕・Esc・戻るボタン）。開いた画像のままなら、小さな画像の位置へ縮めてから閉じる */
  const close = () => {
    if (closing.current) return;
    if (!zoomFrom || reduced || index !== start) return onClose();
    closing.current = true;
    Animated.timing(enter, { toValue: 0, duration: 180, easing: Easing.in(Easing.cubic), useNativeDriver: native }).start(() => onClose());
  };

  // iPhone：ダブルタップで拡大・元に戻す（2 本指の拡大は ScrollView がする）。1 回だけなら、少し待ってから上下のボタンを隠す・出す
  const pages = useRef<(ScrollView | null)[]>([]);
  // 2 回目かどうかは、1 回目を離してから 2 回目に触れるまでで決める（lib/tapGesture.ts。押している長さで窓が短くならない）
  const [tapGate] = useState(() => createTapGate(DOUBLE_TAP_MS));
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (tapTimer.current && clearTimeout(tapTimer.current)), []);
  const onTapImageIn = () => {
    if (Platform.OS !== "ios") return;
    if (tapGate.pressIn(nowMs()) && tapTimer.current) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
    }
  };
  const onTapImage = (i: number, x: number, y: number) => {
    if (Platform.OS !== "ios") return toggleChrome();
    if (tapGate.press(nowMs()) === "single") {
      if (tapTimer.current) clearTimeout(tapTimer.current);
      tapTimer.current = setTimeout(() => {
        tapTimer.current = null;
        tapGate.settle();
        toggleChrome();
      }, DOUBLE_TAP_MS);
      return;
    }
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = null;
    const sv = pages.current[i] as unknown as { scrollResponderZoomTo?: (r: { x: number; y: number; width: number; height: number; animated?: boolean }) => void } | null;
    if (!sv?.scrollResponderZoomTo) return;
    feedback.tap();
    if (zoomed.current) sv.scrollResponderZoomTo({ x: 0, y: 0, width, height: pageHeight, animated: true });
    else {
      const w = width / DOUBLE_TAP_ZOOM;
      const h = pageHeight / DOUBLE_TAP_ZOOM;
      sv.scrollResponderZoomTo({ x: Math.max(0, x - w / 2), y: Math.max(0, y - h / 2), width: w, height: h, animated: true });
    }
  };

  const go = (i: number) => {
    const next = Math.max(0, Math.min(images.length - 1, i));
    pager.current?.scrollTo({ x: next * width, animated: true });
    setIndex(next);
  };
  // パソコンでは Esc で閉じ、← → でめくる
  useWebKeys((e) => {
    if (e.key === "Escape") {
      close();
      return true;
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      go(index + (e.key === "ArrowLeft" ? -1 : 1));
      return true;
    }
  });
  const arrows = Platform.OS === "web" && images.length > 1;
  // 説明（ALT）：3 行まで。押すと全部
  const alt = current.meta?.alt?.trim();
  const [altOpen, setAltOpen] = useState(false);
  const [altFor, setAltFor] = useState(index);
  if (altFor !== index) {
    setAltFor(index);
    setAltOpen(false);
  }
  const copyable = canCopyImage();
  const copy = () => {
    feedback.tap();
    copyImage(local ? current.url : bestImageUrl(current.url))
      .then(() => toast(t("画像をコピーしました")))
      .catch((e: unknown) => toast(e instanceof Error ? e.message : t("画像をコピーできませんでした"), "error"));
  };
  const copyUrl = () => {
    feedback.tap();
    Clipboard.setStringAsync(bestImageUrl(current.url))
      .then(() => toast(t("画像の URL をコピーしました")))
      .catch(() => toast(t("コピーできませんでした"), "error"));
  };

  return (
    <Modal
      visible
      // 透明にして、はらっているあいだ後ろの画面が透けて見えるように（黒い地は下の Animated.View）
      transparent
      animationType="none"
      onRequestClose={close}
      supportedOrientations={["portrait"]}
      statusBarTranslucent
    >
      <Animated.View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "#000000", opacity: fade }} />
      <ThemeScope style={{ backgroundColor: "transparent", paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {/* 黒い地なので、明るいテーマでもステータスバーは白で描く（閉じると元に戻る） */}
        <StatusBar style="light" hidden={!chromeOn} />
        <Animated.View
          pointerEvents={chromeOn ? "auto" : "none"}
          style={{ height: 42, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, opacity: chrome }}
        >
          <Txt tone="sub" className="flex-1 text-[12px]" numberOfLines={1}>
            {local ? t("暗号化された画像") : fileName(current.url)}
            {images.length > 1 ? `  ${index + 1}/${images.length}` : ""}
          </Txt>
          <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} hitSlop={12} onPress={close}>
            <View className="h-[32px] w-[32px] items-center justify-center rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.16)" }}>
              <Icon name="close" size={18} color="#fff" />
            </View>
          </Pressable>
        </Animated.View>
        <Animated.View
          style={{
            flex: 1,
            transform: [{ translateX: enterX }, { translateY: Animated.add(drag, enterY) }, { scale: Animated.multiply(shrink, enterScale) }],
          }}
        >
        {/* 手の動きと Web 版の画像のドラッグ止めは、ふつうの View に付ける（Animated.View の ref は DOM の要素にならない） */}
        <View ref={stage} style={{ flex: 1 }} {...dismiss.panHandlers}>
        <ScrollView
          scrollsToTop={false}
          ref={pager}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          contentOffset={{ x: start * width, y: 0 }}
          onLayout={() => {
            // contentOffset が効かない環境もあるので、最初の 1 回だけ開いた画像の位置へ動かす
            if (placed.current) return;
            placed.current = true;
            pager.current?.scrollTo({ x: start * width, animated: false });
          }}
          // Web では onMomentumScrollEnd が来ないので、めくっている途中の位置からも何枚目かを決める
          scrollEventThrottle={64}
          onScroll={(e) => setIndex(Math.max(0, Math.min(images.length - 1, Math.round(e.nativeEvent.contentOffset.x / width))))}
          onMomentumScrollEnd={(e) => {
            setIndex(Math.round(e.nativeEvent.contentOffset.x / width));
            zoomed.current = false;
          }}
        >
          {images.map((img, i) =>
            // 画像を置くのは、いま見ているページと前後 1 枚だけ（ほかは同じ大きさの空き。めくる動き・位置は変わらない）。
            // 前は全部のページの画像を画面の大きさで読み込んでいて、写真の多い投稿（20 枚まで）を開くとメモリを大きく使っていた
            Math.abs(i - index) > 1 ? (
              <View key={img.url + i} style={{ width, height: pageHeight }} />
            ) : (
            <ScrollView
              key={img.url + i}
              ref={(r) => {
                pages.current[i] = r;
              }}
              // 拡大しているあいだは、はらっても閉じない（拡大した写真を動かす）
              scrollEventThrottle={64}
              onScroll={(e) => {
                if (i === index) zoomed.current = (e.nativeEvent.zoomScale ?? 1) > 1.01;
              }}
              style={{ width, height: pageHeight }}
              contentContainerStyle={{ width, height: pageHeight, alignItems: "center", justifyContent: "center" }}
              maximumZoomScale={4}
              minimumZoomScale={1}
              // 拡大していないときに縦へはらう動きを、この ScrollView のはね返りで取らない（はらって閉じるに渡す）
              alwaysBounceVertical={false}
              alwaysBounceHorizontal={false}
              centerContent
              showsHorizontalScrollIndicator={false}
              showsVerticalScrollIndicator={false}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={img.meta?.alt ? t("画像：{alt}", { alt: img.meta.alt }) : t("画像")}
                accessibilityHint={chromeOn ? t("押すと上下のボタンを隠します") : t("押すと上下のボタンを出します")}
                onPressIn={onTapImageIn}
                onPress={(e) => onTapImage(i, e.nativeEvent.locationX, e.nativeEvent.locationY)}
              >
                <ViewerImage img={img} local={local} width={width} height={pageHeight} />
              </Pressable>
            </ScrollView>
            ),
          )}
        </ScrollView>
        </View>
        </Animated.View>
        {arrows
          ? ([-1, 1] as const).map((d) => {
              const disabled = d < 0 ? index === 0 : index === images.length - 1;
              return (
                <Animated.View
                  key={d}
                  pointerEvents={chromeOn ? "box-none" : "none"}
                  style={{ position: "absolute", top: insets.top + 42 + pageHeight / 2 - 22, [d < 0 ? "left" : "right"]: 14, opacity: chrome }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={d < 0 ? t("前の画像") : t("次の画像")}
                    disabled={disabled}
                    onPress={() => go(index + d)}
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: "rgba(255,255,255,0.16)",
                      opacity: disabled ? 0.3 : 1,
                    }}
                  >
                    <Icon name={d < 0 ? "chevron-left" : "chevron-right"} size={24} color="#fff" />
                  </Pressable>
                </Animated.View>
              );
            })
          : null}
        {alt ? (
          // 説明（ALT）。写真の下に字幕のように出す（暗い帯なので、どのテーマでも白い文字）
          <Animated.View
            pointerEvents={chromeOn ? "box-none" : "none"}
            style={{ position: "absolute", left: 14, right: 14, bottom: insets.bottom + 52, alignItems: "center", opacity: chrome }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("画像の説明：{alt}", { alt })}
              accessibilityHint={altOpen ? t("押すと短くします") : t("押すと全部を出します")}
              onPress={() => setAltOpen((o) => !o)}
              style={{ maxWidth: 560, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "rgba(0,0,0,0.62)" }}
            >
              <View className="flex-row items-center gap-[6px] pb-[2px]">
                <View className="rounded-[4px] px-[5px]" style={{ backgroundColor: "rgba(255,255,255,0.22)" }}>
                  <Txt className="text-[10px] font-bold" style={{ color: "#ffffff" }}>
                    ALT
                  </Txt>
                </View>
              </View>
              <Txt className="text-[13px] leading-[19px]" style={{ color: "#ffffff" }} numberOfLines={altOpen ? undefined : 3}>
                {alt}
              </Txt>
            </Pressable>
          </Animated.View>
        ) : null}
        {local ? (
          // DM で届いた写真（この端末の中で復号したもの）：iPhone は共有シートから写真に保存できる。ほかでは何も出さない（場所だけあける）
          <Animated.View
            pointerEvents={chromeOn ? "auto" : "none"}
            style={{ height: 42, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 18, paddingHorizontal: 14, opacity: chrome }}
          >
            {copyable ? <BarButton icon="copy" label={t("コピー")} a11y={t("画像をコピー")} onPress={copy} /> : null}
            {canShareFile ? <BarButton icon="share" label={t("保存・共有")} a11y={t("写真を保存・共有")} onPress={() => shareFile(current.url)} /> : null}
          </Animated.View>
        ) : (
        <Animated.View
          pointerEvents={chromeOn ? "auto" : "none"}
          style={{ height: 42, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 18, paddingHorizontal: 14, opacity: chrome }}
        >
          {copyable ? <BarButton icon="copy" label={t("コピー")} a11y={t("画像をコピー（長押しで URL をコピー）")} onPress={copy} onLongPress={copyUrl} /> : null}
          <BarButton icon="external" label={t("ブラウザで開く")} a11y={t("ブラウザで開く")} onPress={() => openUrl(bestImageUrl(current.url))} />
          <BarButton icon="share" label={t("共有")} a11y={t("共有")} onPress={() => shareText(bestImageUrl(current.url), bestImageUrl(current.url))} />
        </Animated.View>
        )}
      </ThemeScope>
    </Modal>
  );
}

/** 全画面の下の帯のボタン（アイコンと短い名前） */
function BarButton({ icon, label, a11y, onPress, onLongPress }: { icon: "copy" | "share" | "external"; label: string; a11y: string; onPress: () => void; onLongPress?: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y} hitSlop={10} onPress={onPress} onLongPress={onLongPress} className="flex-row items-center gap-[6px]">
      <Icon name={icon} size={16} tone="sub" />
      <Txt tone="sub" className="text-[12px]">
        {label}
      </Txt>
    </Pressable>
  );
}

/** 全画面の 1 枚。読めなかったら、予備の URL（imeta の fallback・自分の Blossom サーバー）を順に試す */
function ViewerImage({ img, local, width, height }: { img: Img; local: boolean; width: number; height: number }) {
  const src = useImageCandidates(img.url, local ? undefined : img.meta);
  return (
    <Image
      source={src.uri ?? img.url}
      placeholder={img.meta?.blurhash ? { blurhash: img.meta.blurhash } : undefined}
      style={{ width, height }}
      contentFit="contain"
      transition={0}
      accessibilityLabel={img.meta?.alt}
      onLoad={src.onLoad}
      onError={src.onError}
    />
  );
}
