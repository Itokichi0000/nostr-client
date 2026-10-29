import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import { useRef, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWebKeys } from "@/hooks/useWebKeys";
import { openUrl } from "@/lib/openUrl";
import { useOverlayOpen } from "@/lib/overlay";
import type { ImageMeta } from "@/lib/content";
import { canShareFile, shareFile, shareText } from "@/lib/share";
import { ThemeScope } from "@/theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { IMAGE_FADE_MS } from "@/lib/imageFade";

export type Img = { url: string; meta?: ImageMeta };

/** 一度わかった縦横比を覚えておく（一覧で行が使い回されても高さがぶれないように） */
const ratios = new Map<string, number>();
/** 読み込めなかった画像（行が使い回されても、大きな空の枠を出し直さないように） */
const failedUrls = new Set<string>();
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
  onPress: () => void;
  onRatio?: (r: number) => void;
  overlay?: string;
  label: string;
  /** 読み込めなかったら小さな行にする（1 枚だけのとき） */
  compact?: boolean;
}) {
  const [failed, setFailed] = useState(() => failedUrls.has(img.url));
  if (failed && compact) {
    // 1 枚だけの画像が読めないときは、小さな行にしてブラウザで開けるようにする
    return (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="画像を読み込めませんでした。ブラウザで開く"
        onPress={() => openUrl(img.url)}
        className="h-[44px] flex-1 flex-row items-center gap-[8px] rounded-[12px] bg-chip px-[12px]"
      >
        <Icon name="image" size={16} tone="sub" />
        <Txt tone="sub" className="flex-1 text-[12px]" numberOfLines={1}>
          画像を読み込めませんでした · {fileName(img.url)}
        </Txt>
        <Icon name="external" size={16} tone="sub" />
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={img.meta?.alt ? `画像：${img.meta.alt}。${label}` : label}
      onPress={() => (failed ? openUrl(img.url) : onPress())}
      className="items-center justify-center overflow-hidden rounded-[12px] bg-chip"
      style={{ aspectRatio: ratio, flex: 1 }}
    >
      {failed ? (
        <Txt tone="sub" className="px-[8px] text-center text-[12px]" numberOfLines={2}>
          画像を読み込めませんでした{"\n"}
          {fileName(img.url)}
        </Txt>
      ) : (
        <Image
          source={img.url}
          placeholder={img.meta?.blurhash ? { blurhash: img.meta.blurhash } : undefined}
          style={{ width: "100%", height: "100%" }}
          contentFit="cover"
          transition={IMAGE_FADE_MS}
          recyclingKey={img.url}
          onLoad={(e) => {
            const { width, height } = e.source;
            if (width > 0 && height > 0) {
              const r = width / height;
              ratios.set(img.url, r);
              onRatio?.(r);
            }
          }}
          onError={() => {
            failedUrls.add(img.url);
            setFailed(true);
          }}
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
    </Pressable>
  );
}

/** 投稿内の画像。1 枚なら縦横比どおり、2 枚以上は 2 列のマス目。タップで全体表示 */
export function Gallery({ images }: { images: Img[] }) {
  const [viewer, setViewer] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const open = (i: number) => setViewer(i);

  let body;
  if (images.length === 1) {
    const r = knownRatio(images[0]) ?? DEFAULT_RATIO;
    body = (
      <View className="flex-row">
        <Tile
          key={images[0].url}
          img={images[0]}
          ratio={Math.min(MAX_RATIO, Math.max(MIN_RATIO, r))}
          onPress={() => open(0)}
          onRatio={() => setTick((t) => t + 1)}
          label="画像。タップで拡大"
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
                  onPress={() => open(index)}
                  overlay={index === shown.length - 1 && rest > 0 ? `+${rest}` : undefined}
                  label={`画像 ${index + 1}/${images.length}。タップで拡大`}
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
      {viewer !== null ? <ImageViewer images={images} start={viewer} onClose={() => setViewer(null)} /> : null}
    </>
  );
}

/** 全画面の画像ビューア。左右にめくれて、2 本指で拡大できる */
export function ImageViewer({
  images,
  start,
  onClose,
  local = false,
}: {
  images: Img[];
  start: number;
  onClose: () => void;
  /** この端末の中の画像（DM で復号したもの）。ファイル名・ブラウザで開く・共有を出さない */
  local?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [index, setIndex] = useState(start);
  const current = images[index] ?? images[0];
  const pager = useRef<ScrollView>(null);
  const placed = useRef(false);
  const pageHeight = height - insets.top - insets.bottom - 84;
  // 開いているあいだ、Esc で下の画面まで戻らないように
  useOverlayOpen(true);

  const go = (i: number) => {
    const next = Math.max(0, Math.min(images.length - 1, i));
    pager.current?.scrollTo({ x: next * width, animated: true });
    setIndex(next);
  };
  // パソコンでは Esc で閉じ、← → でめくる
  useWebKeys((e) => {
    if (e.key === "Escape") {
      onClose();
      return true;
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      go(index + (e.key === "ArrowLeft" ? -1 : 1));
      return true;
    }
  });
  const arrows = Platform.OS === "web" && images.length > 1;

  return (
    <Modal
      visible
      transparent={false}
      animationType="none"
      onRequestClose={onClose}
      supportedOrientations={["portrait"]}
    >
      <ThemeScope style={{ backgroundColor: "#000000", paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {/* 黒い地なので、明るいテーマでもステータスバーは白で描く（閉じると元に戻る） */}
        <StatusBar style="light" />
        <View className="h-[42px] flex-row items-center gap-[10px] border-b border-line px-[14px]">
          <Txt tone="sub" className="flex-1 text-[12px]" numberOfLines={1}>
            {local ? "暗号化された画像" : fileName(current.url)}
            {images.length > 1 ? `  ${index + 1}/${images.length}` : ""}
          </Txt>
          <Pressable accessibilityRole="button" accessibilityLabel="閉じる" hitSlop={12} onPress={onClose}>
            <View className="h-[32px] w-[32px] items-center justify-center rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.16)" }}>
              <Icon name="close" size={18} color="#fff" />
            </View>
          </Pressable>
        </View>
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
          onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
        >
          {images.map((img, i) => (
            <ScrollView
              key={img.url + i}
              style={{ width, height: pageHeight }}
              contentContainerStyle={{ width, height: pageHeight, alignItems: "center", justifyContent: "center" }}
              maximumZoomScale={4}
              minimumZoomScale={1}
              centerContent
              showsHorizontalScrollIndicator={false}
              showsVerticalScrollIndicator={false}
            >
              <Image
                source={img.url}
                placeholder={img.meta?.blurhash ? { blurhash: img.meta.blurhash } : undefined}
                style={{ width, height: pageHeight }}
                contentFit="contain"
                transition={0}
                accessibilityLabel={img.meta?.alt}
              />
            </ScrollView>
          ))}
        </ScrollView>
        {arrows
          ? ([-1, 1] as const).map((d) => {
              const disabled = d < 0 ? index === 0 : index === images.length - 1;
              return (
                <Pressable
                  key={d}
                  accessibilityRole="button"
                  accessibilityLabel={d < 0 ? "前の画像" : "次の画像"}
                  disabled={disabled}
                  onPress={() => go(index + d)}
                  style={{
                    position: "absolute",
                    top: insets.top + 42 + pageHeight / 2 - 22,
                    [d < 0 ? "left" : "right"]: 14,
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
              );
            })
          : null}
        {local ? (
          // DM で届いた写真（この端末の中で復号したもの）：iPhone は共有シートから写真に保存できる。ほかでは何も出さない（場所だけあける）
          <View className="h-[42px] flex-row items-center justify-end border-t border-line px-[14px]">
            {canShareFile ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="写真を保存・共有"
                hitSlop={10}
                onPress={() => shareFile(current.url)}
                className="flex-row items-center gap-[6px]"
              >
                <Icon name="share" size={16} tone="sub" />
                <Txt tone="sub" className="text-[12px]">
                  保存・共有
                </Txt>
              </Pressable>
            ) : null}
          </View>
        ) : (
        <View className="h-[42px] flex-row items-center justify-end gap-[18px] border-t border-line px-[14px]">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="ブラウザで開く"
            hitSlop={10}
            onPress={() => openUrl(current.url)}
            className="flex-row items-center gap-[6px]"
          >
            <Icon name="external" size={16} tone="sub" />
            <Txt tone="sub" className="text-[12px]">
              ブラウザで開く
            </Txt>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="共有"
            hitSlop={10}
            onPress={() => shareText(current.url, current.url)}
            className="flex-row items-center gap-[6px]"
          >
            <Icon name="share" size={16} tone="sub" />
            <Txt tone="sub" className="text-[12px]">
              共有
            </Txt>
          </Pressable>
        </View>
        )}
      </ThemeScope>
    </Modal>
  );
}
