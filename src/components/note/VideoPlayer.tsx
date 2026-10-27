import { useState } from "react";
import { Pressable, View } from "react-native";

import { openUrl } from "@/lib/openUrl";
import { shortLink } from "@/lib/format";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";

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

function NativeVideo({ url, mod }: { url: string; mod: VideoModule }) {
  const player = mod.useVideoPlayer(url, (p) => {
    p.loop = false;
    p.play();
  });
  return (
    <mod.VideoView
      player={player}
      style={{ width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000" }}
      contentFit="contain"
      nativeControls
      fullscreenOptions={{ enable: true }}
    />
  );
}

/**
 * 投稿の中の動画。最初は再生ボタンだけを出し、押したときに読み込む（一覧で通信と電池を使いすぎないように）。
 * local：この端末の中の動画（DM で復号したもの）。ブラウザで開く・URL の行は出さず、すぐ再生する
 */
export function VideoPlayer({ url, local = false }: { url: string; local?: boolean }) {
  const [playing, setPlaying] = useState(local);
  const open = () => openUrl(url);

  if (playing && Video) {
    return (
      <View className="overflow-hidden rounded-[12px]">
        <NativeVideo url={url} mod={Video} />
      </View>
    );
  }
  if (local && !Video) {
    return (
      <View className="items-center justify-center rounded-[12px] bg-chip px-[12px]" style={{ aspectRatio: 16 / 9 }}>
        <Txt tone="sub" className="text-center text-[12px]">
          このビルドでは動画を再生できません。新しいビルドに更新してください
        </Txt>
      </View>
    );
  }
  return (
    <View className="overflow-hidden rounded-[12px] bg-chip">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={Video ? "動画を再生" : "動画をブラウザで開く"}
        onPress={Video ? () => setPlaying(true) : open}
        className="items-center justify-center gap-[8px]"
        style={{ aspectRatio: 16 / 9 }}
      >
        <View className="h-[54px] w-[54px] items-center justify-center rounded-full bg-accent">
          <Icon name="play" size={28} tone="panel" />
        </View>
        <Txt tone="sub" className="text-[11px]">
          {Video ? "タップで再生" : "ブラウザで開く"}
        </Txt>
      </Pressable>
      {local ? null : (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="動画をブラウザで開く"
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
