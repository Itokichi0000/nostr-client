// 声の投稿（NIP-A0）を聞く。押すまで音声は読まない（一覧に並んだ声を全部読みに行かない）
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { memo, useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { resample, type VoiceInfo } from "@/nostr/voice";
import { useTheme } from "@/theme/ThemeProvider";

const BARS = 40;

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** 波形がない声のための、決まった形（URL から作るので、同じ声はいつも同じ形） */
function fallbackWave(url: string): number[] {
  let h = 0;
  for (let i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) >>> 0;
  return Array.from({ length: BARS }, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0;
    return 25 + ((h >>> 8) % 60) * Math.sin(((i + 1) / BARS) * Math.PI);
  });
}

export function Waveform({ values, progress, color, dim }: { values: number[]; progress: number; color: string; dim: string }) {
  return (
    <View className="h-[30px] flex-1 flex-row items-center gap-[2px]" accessible={false}>
      {values.map((v, i) => (
        <View
          key={i}
          className="flex-1 rounded-full"
          style={{ height: Math.max(3, (v / 100) * 30), backgroundColor: i / values.length < progress ? color : dim }}
        />
      ))}
    </View>
  );
}

/** 再生中の声（押したときだけ作る） */
function Playing({ info, wave, onEnd }: { info: VoiceInfo; wave: number[]; onEnd: () => void }) {
  const { colors } = useTheme();
  const player = useAudioPlayer({ uri: info.url });
  const status = useAudioPlayerStatus(player);
  useEffect(() => {
    player.play();
  }, [player]);
  useEffect(() => {
    if (status.didJustFinish) onEnd();
  }, [status.didJustFinish, onEnd]);
  const total = status.duration || info.duration || 0;
  const progress = total > 0 ? status.currentTime / total : 0;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={status.playing ? "声を止める" : "声を続ける"}
        onPress={() => (status.playing ? player.pause() : player.play())}
        className="h-[38px] w-[38px] items-center justify-center rounded-full bg-accent"
      >
        <Icon name={status.playing ? "pause" : "play"} size={16} tone="panel" />
      </Pressable>
      <Waveform values={wave} progress={progress} color={colors.accent} dim={colors.line} />
      <Txt tone="sub" className="w-[38px] text-right text-[11.5px]">
        {fmt(status.currentTime || 0)}
      </Txt>
    </>
  );
}

export const VoicePlayer = memo(function VoicePlayer({ info }: { info: VoiceInfo }) {
  const { colors } = useTheme();
  const [on, setOn] = useState(false);
  const wave = resample(info.waveform ?? fallbackWave(info.url), BARS);
  return (
    <View className="flex-row items-center gap-[10px] rounded-[20px] rounded-bl-[6px] bg-soft px-[10px] py-[8px]" accessibilityLabel={`声の投稿${info.duration ? `、${Math.round(info.duration)} 秒` : ""}`}>
      {on ? (
        <Playing info={info} wave={wave} onEnd={() => setOn(false)} />
      ) : (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel="声を聞く" onPress={() => setOn(true)} className="h-[38px] w-[38px] items-center justify-center rounded-full bg-accent">
            <Icon name="play" size={16} tone="panel" />
          </Pressable>
          <Waveform values={wave} progress={0} color={colors.accent} dim={colors.line} />
          <Txt tone="sub" className="w-[38px] text-right text-[11.5px]">
            {info.duration ? fmt(info.duration) : "声"}
          </Txt>
        </>
      )}
    </View>
  );
});
