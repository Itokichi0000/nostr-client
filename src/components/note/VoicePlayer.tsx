// 声ののろしの再生。押したものだけ音を読み込み、同時に鳴るのは 1 つだけ（ほかを押すと前のものは止まる）。
// 波形は投稿に入っていればそれ、なければ投稿ごとに決まった形で描き、再生したところまで炎の色に
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { memo, useEffect } from "react";
import { Pressable, View } from "react-native";
import { create } from "zustand";

import { fallbackWave, mmss, type Voice } from "@/nostr/voice";
import { useTheme } from "@/theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";

/** いま鳴らしている声（投稿の id） */
const useNowPlaying = create<{ id: string | null }>()(() => ({ id: null }));

export const Waveform = memo(function Waveform({ wave, progress, height = 30 }: { wave: number[]; progress: number; height?: number }) {
  const { colors } = useTheme();
  return (
    <View className="flex-1 flex-row items-center" style={{ height, gap: 2 }}>
      {wave.map((v, i) => (
        <View
          key={i}
          style={{
            flex: 1,
            height: Math.max(3, (v / 100) * height),
            borderRadius: 2,
            backgroundColor: i / wave.length < progress ? colors.accent : colors.line,
          }}
        />
      ))}
    </View>
  );
});

function Bar({
  playing,
  progress,
  label,
  wave,
  onToggle,
}: {
  playing: boolean;
  progress: number;
  label: string;
  wave: number[];
  onToggle: () => void;
}) {
  return (
    <View className="flex-row items-center gap-[10px] rounded-[20px] rounded-tl-[6px] bg-chip py-[8px] pl-[8px] pr-[12px]">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? "声を止める" : "声を聞く"}
        onPress={onToggle}
        hitSlop={6}
        className="h-[38px] w-[38px] items-center justify-center rounded-full bg-accent"
      >
        <Icon name={playing ? "pause" : "play"} size={17} tone="panel" />
      </Pressable>
      <Waveform wave={wave} progress={progress} />
      <Txt tone="sub" className="min-w-[34px] text-right text-[12px] font-bold">
        {label}
      </Txt>
    </View>
  );
}

/** 押したあとに作る再生器（一覧の行ごとに音を読み込まない） */
function Active({ id, voice, wave }: { id: string; voice: Voice; wave: number[] }) {
  const player = useAudioPlayer(voice.url);
  const st = useAudioPlayerStatus(player);
  useEffect(() => {
    // マナーモードでも、自分で押した声は聞こえるようにする
    setAudioModeAsync({ playsInSilentMode: true, interruptionMode: "mixWithOthers" }).catch(() => {});
    player.play();
    return () => {
      try {
        player.pause();
      } catch {
        // すでに片づいている
      }
      // 効果音はマナーモードで鳴らさない設定に戻す
      setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers" }).catch(() => {});
    };
  }, [player]);
  useEffect(() => {
    if (st.didJustFinish) useNowPlaying.setState((s) => (s.id === id ? { id: null } : s));
  }, [st.didJustFinish, id]);
  const duration = st.duration || voice.duration || 0;
  const progress = duration > 0 ? st.currentTime / duration : 0;
  return (
    <Bar
      playing={st.playing}
      progress={progress}
      wave={wave}
      label={mmss(st.playing || st.currentTime > 0 ? st.currentTime : duration)}
      onToggle={() => (st.playing ? player.pause() : player.play())}
    />
  );
}

export function VoicePlayer({ id, voice }: { id: string; voice: Voice }) {
  const active = useNowPlaying((s) => s.id === id);
  const wave = voice.waveform ?? fallbackWave(id);
  return (
    <View accessibilityLabel={`声ののろし${voice.duration ? `、${Math.round(voice.duration)} 秒` : ""}`}>
      {active ? (
        <Active id={id} voice={voice} wave={wave} />
      ) : (
        <Bar
          playing={false}
          progress={0}
          wave={wave}
          label={voice.duration ? mmss(voice.duration) : "声"}
          onToggle={() => useNowPlaying.setState({ id })}
        />
      )}
    </View>
  );
}
