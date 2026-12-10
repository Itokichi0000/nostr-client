import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { openUrl } from "@/lib/openUrl";
import { useTorBlocks } from "@/nostr/tor/useTorRoute";
import { shortLink } from "@/lib/format";
import { canShareFile, shareFile } from "@/lib/share";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { t } from "@/i18n";

type VideoModule = typeof import("expo-video");

/** expo-video は入っていない古いビルドでも落ちないよう、あるときだけ使う（なければブラウザで開く） */
function loadVideo(): VideoModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-video") as VideoModule;
  } catch {
    return null;
  }
}
const Video = loadVideo();

/** expo-video の部品（入っていないビルドでは null）。ショート動画の画面（components/media/ShortVideo.tsx）も使う */
export const videoModule = (): VideoModule | null => Video;

function NativeVideo({ url, mod, onError, onTimecode, aspect = 16 / 9 }: { url: string; mod: VideoModule; onError: () => void; onTimecode?: (time: number) => void; aspect?: number }) {
  const player = mod.useVideoPlayer(url, (p) => {
    p.loop = false;
    p.play();
  });
  // ほかの画面を上に開いたら止める（iPhone は前の画面を閉じずに残すので、音が後ろで鳴り続けていた）
  useFocusEffect(
    useCallback(
      () => () => {
        try {
          player.pause();
        } catch {
          // 片づけ終わった player
        }
      },
      [player],
    ),
  );
  // 読めない形式（iPhone は WebM を再生できない）・届かないときは、黒い枠のままにせずわけを出す
  useEffect(() => {
    const sub = player.addListener("statusChange", ({ status }) => {
      if (status === "error") onError();
    });
    return () => sub.remove();
  }, [player, onError]);
  return (
    <View>
      <mod.VideoView
        player={player}
        style={{ width: "100%", aspectRatio: aspect, backgroundColor: "#000" }}
        contentFit="contain"
        nativeControls
        fullscreenOptions={{ enable: true }}
      />
      {onTimecode ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("現在の再生位置にコメントする")}
          onPress={() => {
            const t = player.currentTime;
            if (Number.isFinite(t) && t >= 0) onTimecode(t);
          }}
          className="flex-row items-center justify-center gap-[6px] bg-chip py-[9px]"
        >
          <Icon name="reply" size={15} tone="accent" />
          <Txt className="text-[12px] font-bold">{t("この場面にコメント")}</Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * 投稿の中の動画。最初は再生ボタンだけを出し、押したときに読み込む（一覧で通信と電池を使いすぎないように）。
 * local：この端末の中の動画（DM で復号したもの）。ブラウザで開く・URL の行は出さず、すぐ再生する
 */
export function VideoPlayer({
  url,
  local = false,
  onTimecode,
  aspect,
  autoStart = false,
  fallback,
}: {
  url: string;
  local?: boolean;
  onTimecode?: (seconds: number) => void;
  /** 枠の縦横比（幅 / 高さ。縦の短い動画は 9/16 など。省略すると 16:9） */
  aspect?: number;
  /** 押して読み込む前の絵を、呼ぶ側で出したとき（動画の投稿のカード）。すぐ読み込んで再生する */
  autoStart?: boolean;
  /** 再生できなかったときに出すもの（ライブ配信は「外で開く」。省略すると「ブラウザで開く」） */
  fallback?: ReactNode;
}) {
  const [playing, setPlaying] = useState(local || autoStart);
  const [failed, setFailed] = useState(false);
  const fail = useCallback(() => setFailed(true), []);
  const open = () => openUrl(url);
  // Tor：iPhone の動画（AVPlayer）は Tor に通せない。Tor につながる前も読まない（端末の中の動画は止めない）
  const torBlocked = useTorBlocks(local ? null : url, "video");

  if (torBlocked) {
    return (
      <View className="items-center justify-center rounded-[12px] bg-chip px-[12px]" style={{ aspectRatio: aspect ?? 16 / 9 }} testID="video-tor-blocked">
        <Txt tone="sub" className="text-center text-[12px] leading-[18px]">
          {t("Tor を使っているあいだは、動画を読み込みません")}
        </Txt>
      </View>
    );
  }

  if (failed && fallback) return <>{fallback}</>;
  if (failed) {
    return (
      <View className="items-center justify-center gap-[8px] rounded-[12px] bg-chip px-[12px]" style={{ aspectRatio: 16 / 9 }}>
        <Txt tone="sub" className="text-center text-[12px] leading-[18px]">
          {local ? t("この端末では再生できない形式の動画です") : t("動画を再生できませんでした")}
        </Txt>
        {local && canShareFile ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("動画を保存・共有")} onPress={() => shareFile(url)} className="rounded-full bg-accent px-[14px] py-[7px]">
            <Txt tone="panel" className="text-[12.5px] font-bold">
              {t("保存・共有")}
            </Txt>
          </Pressable>
        ) : !local ? (
          <Pressable accessibilityRole="link" accessibilityLabel={t("動画をブラウザで開く")} onPress={open} className="rounded-full bg-accent px-[14px] py-[7px]">
            <Txt tone="panel" className="text-[12.5px] font-bold">
              {t("ブラウザで開く")}
            </Txt>
          </Pressable>
        ) : null}
      </View>
    );
  }
  if (playing && Video) {
    return (
      <View className="overflow-hidden rounded-[12px]">
        <NativeVideo url={url} mod={Video} onError={fail} onTimecode={onTimecode} aspect={aspect} />
      </View>
    );
  }
  if (local && !Video) {
    return (
      <View className="items-center justify-center rounded-[12px] bg-chip px-[12px]" style={{ aspectRatio: 16 / 9 }}>
        <Txt tone="sub" className="text-center text-[12px]">
          {t("このビルドでは動画を再生できません。新しいビルドに更新してください")}
        </Txt>
      </View>
    );
  }
  return (
    <View className="overflow-hidden rounded-[12px] bg-chip">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={Video ? t("動画を再生") : t("動画をブラウザで開く")}
        onPress={Video ? () => setPlaying(true) : open}
        className="items-center justify-center gap-[8px]"
        style={{ aspectRatio: 16 / 9 }}
      >
        <View className="h-[54px] w-[54px] items-center justify-center rounded-full bg-accent">
          <Icon name="play" size={28} tone="panel" />
        </View>
        <Txt tone="sub" className="text-[11px]">
          {Video ? t("タップで再生") : t("ブラウザで開く")}
        </Txt>
      </Pressable>
      {local ? null : (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t("動画をブラウザで開く")}
          onPress={open}
          className="flex-row items-center gap-[6px] border-t border-line px-[8px] py-[4px]"
        >
          <Txt tone="sub" className="flex-1 text-[11px]" numberOfLines={1}>
            {shortLink(url)}
          </Txt>
          <Icon name="external" size={14} tone="sub" />
        </Pressable>
      )}
    </View>
  );
}
