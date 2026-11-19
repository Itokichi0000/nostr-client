// DM の写真・動画（NIP-17 の kind 15）。暗号文を取りに行き、この端末の中で復号して出す。
// 写真はすぐ読み、動画は大きいので押してから読む。送っているあいだは、選んだ写真をそのまま出す
import { Image } from "expo-image";
import { memo, useEffect, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { ImageViewer } from "@/components/note/Gallery";
import { VideoPlayer } from "@/components/note/VideoPlayer";
import { Txt } from "@/components/Txt";
import { AUTO_DM_MEDIA_BYTES, cachedDmMedia, inlineMime, loadDmMedia } from "@/lib/dmMedia";
import { IMAGE_FADE_MS } from "@/lib/imageFade";
import { shareFile } from "@/lib/share";
import type { DmFile, DmLocalMedia } from "@/nostr/dm/types";
import { t } from "@/i18n";

/** 吹き出しの中の写真の幅 */
const WIDTH = 230;
const MIN_RATIO = 0.6;
const MAX_RATIO = 1.9;

const sizeText = (bytes?: number) =>
  !bytes ? "" : bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;

/** DM のほかの方式で暗号化された写真・動画の読み方（auto：見えたので読む＝大きいものは断ってよい） */
export type MediaSource = { mime: string; dim?: string; size?: number; cached: () => string | null; load: (auto: boolean) => Promise<string> };

function kindOf(mime: string): "image" | "video" | "audio" | "other" {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "other";
}

export const DmMedia = memo(function DmMedia({
  file,
  local,
  dim,
  onPress,
  onLongPress,
  size,
  source,
}: {
  file?: DmFile;
  /** DM のほかの方式で暗号化されたもの（Marmot のグループの写真・動画）。読み方を渡す */
  source?: MediaSource;
  local?: DmLocalMedia;
  dim?: boolean;
  /** 押したときの動き（送れなかったときのメニューなど）。なければ拡大・再生 */
  onPress?: () => void;
  /** 長押し（返信のメニュー） */
  onLongPress?: () => void;
  /** 一覧（会話の写真・動画）の小さな四角で出すときの大きさ */
  size?: number;
}) {
  const mime = file?.mime ?? source?.mime ?? local?.mime ?? "application/octet-stream";
  const meta = file ?? source;
  const kind = kindOf(mime);
  const [uri, setUri] = useState<string | null>(() => local?.uri ?? (file ? cachedDmMedia(file) : (source?.cached() ?? null)));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [viewer, setViewer] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [tick, setTick] = useState(0);

  const [fw, fh] = (meta?.dim ?? "").split("x").map(Number);
  const w = fw > 0 ? fw : local?.width;
  const h = fh > 0 ? fh : local?.height;
  const ratio = size ? 1 : w && h ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, w / h)) : kind === "video" ? 16 / 9 : 4 / 3;
  const width = size ?? WIDTH;

  // 写真は見えたらすぐ読む（動画・ほかのファイルは押してから）
  const auto = kind === "image";
  useEffect(() => {
    if (uri || !meta || (!auto && tick === 0)) return;
    let alive = true;
    setLoading(true);
    setError(null);
    // 押さずに読むときは上限を小さくする（大きいものは押してから）
    (file ? loadDmMedia(file, tick === 0 ? AUTO_DM_MEDIA_BYTES : undefined) : source!.load(tick === 0))
      .then((u) => alive && setUri(u))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [file, source, meta, uri, auto, tick]);

  const retry = () => setTick((t) => t + 1);

  if (error) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={kind === "video" ? t("動画を読み込めませんでした。押すともう一度") : t("写真を読み込めませんでした。押すともう一度")}
        onPress={retry}
        className="flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[10px]"
        style={{ width }}
      >
        <Icon name="flag" size={15} tone="hot" />
        <View className="flex-1">
          <Txt tone="sub" className="text-[12px] leading-[17px]" numberOfLines={3}>
            {size ? t("読み込めませんでした") : error}
          </Txt>
          <Txt tone="accent" className="text-[12px] font-bold">
            {t("押すともう一度")}
          </Txt>
        </View>
      </Pressable>
    );
  }

  if (kind === "image") {
    return (
      <>
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel={uri ? t("暗号化された写真。タップで拡大") : t("暗号化された写真を読み込み中")}
          disabled={!uri && !onPress}
          onPress={onPress ?? (() => setViewer(true))}
          onLongPress={onLongPress}
          delayLongPress={350}
          className={`overflow-hidden bg-chip ${size ? "rounded-[10px]" : "rounded-[16px]"}`}
          style={{ width, aspectRatio: ratio, opacity: dim ? 0.6 : 1 }}
        >
          {uri ? (
            // 復号できたら、ふわっと出る（一覧の写真と同じ長さ。lib/imageFade.ts）
            <Image source={uri} style={{ width: "100%", height: "100%" }} contentFit="cover" transition={IMAGE_FADE_MS} />
          ) : (
            <View className="flex-1 items-center justify-center">
              {loading && !size ? <Loading label={t("復号しています")} /> : <Icon name="image" size={26} tone="sub" />}
            </View>
          )}
        </Pressable>
        {viewer && uri ? <ImageViewer images={[{ url: uri }]} start={0} onClose={() => setViewer(false)} local /> : null}
      </>
    );
  }

  if (kind === "video") {
    // iPhone の再生は WebM を読めない（ブラウザ・Android から届く動画に多い）。黒い枠を出さず、保存・共有の案内にする
    if (playing && uri && !size && Platform.OS === "ios" && mime === "video/webm") {
      return (
        <View className="items-center justify-center gap-[8px] rounded-[16px] bg-chip px-[12px]" style={{ width, aspectRatio: ratio }}>
          <Txt tone="sub" className="text-center text-[12px] leading-[18px]">
            {t("iPhone では再生できない形式（WebM）の動画です")}
          </Txt>
          <Pressable accessibilityRole="button" accessibilityLabel={t("動画を保存・共有")} onPress={() => shareFile(uri)} className="rounded-full bg-accent px-[14px] py-[7px]">
            <Txt tone="panel" className="text-[12.5px] font-bold">
              {t("保存・共有")}
            </Txt>
          </Pressable>
        </View>
      );
    }
    if (playing && uri && !size) {
      return (
        <View style={{ width: WIDTH + 30 }}>
          <VideoPlayer url={uri} local />
        </View>
      );
    }
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={meta?.size ? t("暗号化された動画（{size}）。タップで再生", { size: sizeText(meta.size) }) : t("暗号化された動画。タップで再生")}
        onPress={
          onPress ??
          (() => {
            setPlaying(true);
            if (!uri) retry();
          })
        }
        onLongPress={onLongPress}
        delayLongPress={350}
        className={`items-center justify-center gap-[8px] overflow-hidden bg-chip ${size ? "rounded-[10px]" : "rounded-[16px]"}`}
        style={{ width, aspectRatio: ratio, opacity: dim ? 0.6 : 1 }}
      >
        {size ? (
          <View className="h-[34px] w-[34px] items-center justify-center rounded-full bg-accent">
            <Icon name="play" size={18} tone="panel" />
          </View>
        ) : loading ? (
          <Loading label={t("復号しています")} />
        ) : (
          <>
            <View className="h-[50px] w-[50px] items-center justify-center rounded-full bg-accent">
              <Icon name="play" size={26} tone="panel" />
            </View>
            <Txt tone="sub" className="text-[11px]">
              {t("タップで再生")}
              {meta?.size ? ` · ${sizeText(meta.size)}` : ""}
            </Txt>
          </>
        )}
      </Pressable>
    );
  }

  // 音声・そのほかのファイル：Web 版は復号して新しいタブで開く。iPhone は復号したファイルを共有シートに渡す
  // （「ファイル」に保存・ほかのアプリで開く。前は「このアプリでは開けない」だけだった）。Android の共有は文しか渡せない
  const canOpen = Platform.OS === "web" || Platform.OS === "ios";
  const openFile = (u: string) => {
    if (Platform.OS !== "web") return shareFile(u);
    // 写真・動画・音声のほかは、開かずに保存する（送った人が決めた種類のまま、このサイトのページとして開かない）
    if (inlineMime(mime)) window.open(u, "_blank", "noopener");
    else {
      const a = document.createElement("a");
      a.href = u;
      a.download = "noroshi-file";
      a.rel = "noopener";
      a.click();
    }
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("暗号化されたファイル（{mime}）", { mime })}
      disabled={(!canOpen && !onPress) || loading}
      onLongPress={onLongPress}
      delayLongPress={350}
      onPress={() => {
        if (onPress) onPress();
        else if (uri) openFile(uri);
        else if (meta)
          void (file ? loadDmMedia(file) : source!.load(false))
            .then((u) => {
              setUri(u);
              openFile(u);
            })
            .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      }}
      className="flex-row items-center gap-[10px] rounded-[14px] bg-chip px-[12px] py-[10px]"
      style={{ width, opacity: dim ? 0.6 : 1 }}
    >
      <Icon name="article" size={20} tone="accent" />
      <View className="flex-1">
        <Txt className="text-[13px] font-bold" numberOfLines={1}>
          {kind === "audio" ? t("音声（{mime}）", { mime }) : t("ファイル（{mime}）", { mime })}
        </Txt>
        <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
          {[sizeText(meta?.size), canOpen ? t("押すと開きます") : t("このアプリでは開けない種類です")].filter(Boolean).join(" · ")}
        </Txt>
      </View>
    </Pressable>
  );
});
