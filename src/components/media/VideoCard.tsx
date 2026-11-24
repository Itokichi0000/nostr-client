// 動画の投稿（NIP-71 kind 21・22・34235・34236）のカード：表紙（サムネイル）・題・長さ。押すとその場で再生する。
// 縦の短い動画（22・34236）は縦長の枠に。表紙は設定「動画を押すまで読まない」なら灰色の枠
import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { VideoPlayer } from "@/components/note/VideoPlayer";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { IMAGE_FADE_MS } from "@/lib/imageFade";
import { useTextScale } from "@/lib/uxPrefs";
import { durationText, type VideoInfo } from "@/nostr/mediaPosts";
import { TapToLoad, useTapToLoad } from "./TapToLoad";
import { t } from "@/i18n";

/** 縦の短い動画の枠の幅（一覧で画面を埋めすぎないように） */
const SHORT_WIDTH = 230;

export function VideoCard({ info, lead = false }: { info: VideoInfo; lead?: boolean }) {
  const [playing, setPlaying] = useState(false);
  const scale = useTextScale();
  // 表紙がなければ、読むものがないので止めない（押せばそのまま再生する）
  const lazy = useTapToLoad(info.thumb ? [info.thumb] : [], "video");
  const aspect = info.short ? Math.min(info.aspect ?? 9 / 16, 0.8) : (info.aspect ?? 16 / 9);
  const frame = info.short ? { width: SHORT_WIDTH, maxWidth: "100%" as const } : { width: "100%" as const };
  const label = `${t("動画")}${info.title ? t("「{title}」", { title: info.title }) : ""}${info.duration ? t("、{text}", { text: durationText(info.duration) }) : ""}${info.short ? t("、縦の動画") : ""}`;

  return (
    <View className="gap-[6px]" style={frame}>
      {playing ? (
        <VideoPlayer url={info.url} aspect={aspect} autoStart />
      ) : lazy.blocked ? (
        <TapToLoad kind="video" ratio={info.short ? 1.4 : aspect} onPress={lazy.reveal} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("{label}。押すと再生", { label })}
          onPress={() => {
            feedback.tap();
            setPlaying(true);
          }}
          className="items-center justify-center overflow-hidden rounded-[12px] bg-chip"
          // 関数の style にすると、Web 版で縦横比が効かなかった（押した色は付けず、手ごたえだけ返す）
          style={{ width: "100%", aspectRatio: aspect }}
        >
          {info.thumb ? (
            <Image
              source={info.thumb}
              placeholder={info.blurhash ? { blurhash: info.blurhash } : undefined}
              style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
              contentFit="cover"
              transition={IMAGE_FADE_MS}
              recyclingKey={info.thumb}
            />
          ) : null}
          <View className="h-[54px] w-[54px] items-center justify-center rounded-full bg-accent" style={{ boxShadow: "0 2px 12px rgba(0,0,0,0.35)" }}>
            <Icon name="play" size={28} tone="panel" />
          </View>
          {info.duration ? (
            <View className="absolute bottom-[8px] right-[8px] rounded-[6px] px-[6px] py-[2px]" style={{ backgroundColor: "rgba(0,0,0,0.6)" }}>
              <Txt className="text-[11.5px] font-bold" style={{ color: "#ffffff" }}>
                {durationText(info.duration)}
              </Txt>
            </View>
          ) : null}
          {info.short ? (
            <View className="absolute left-[8px] top-[8px] flex-row items-center gap-[3px] rounded-full px-[7px] py-[2px]" style={{ backgroundColor: "rgba(0,0,0,0.55)" }}>
              <Icon name="play" size={10} color="#ffffff" />
              <Txt className="text-[10.5px] font-bold" style={{ color: "#ffffff" }}>
                {t("縦の動画")}
              </Txt>
            </View>
          ) : null}
        </Pressable>
      )}
      {info.title ? (
        <Txt
          className={lead ? "text-[20px] font-bold leading-[28px]" : "text-[14.5px] font-bold leading-[20px]"}
          style={lead && scale !== 1 ? { fontSize: Math.round(20 * scale * 10) / 10, lineHeight: Math.round(28 * scale) } : undefined}
          numberOfLines={2}
        >
          {info.title}
        </Txt>
      ) : null}
    </View>
  );
}
