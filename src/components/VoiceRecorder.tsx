// 声ののろしを録る（投稿画面）。押すと録りはじめ、もう一度押すか 60 秒で止まる。録ったものはその場で聞き直せる
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { downsample, levelOf, mmss, VOICE_MAX_SECONDS } from "@/nostr/voice";
import { Button } from "./Button";
import { Icon } from "./icons/Icon";
import { VoicePlayer, Waveform } from "./note/VoicePlayer";
import { toast } from "./overlay/Toast";
import { Txt } from "./Txt";

export type Recorded = { uri: string; mime: string; seconds: number; waveform: number[] };

/** 声は短いので、片耳・低めの音質で十分（アップロードを軽くする） */
const OPTIONS = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000, isMeteringEnabled: true };

export function VoiceRecorder({ value, onChange }: { value: Recorded | null; onChange: (v: Recorded | null) => void }) {
  const recorder = useAudioRecorder(OPTIONS);
  const state = useAudioRecorderState(recorder, 100);
  const levels = useRef<number[]>([]);
  const [live, setLive] = useState<number[]>([]);
  const [starting, setStarting] = useState(false);

  // 録っているあいだ、0.1 秒ごとに音の大きさを集める（波形にする）
  useEffect(() => {
    if (!state.isRecording) return;
    const id = setInterval(() => {
      const v = levelOf(recorder.getStatus().metering);
      levels.current.push(v);
      setLive((l) => [...l.slice(-39), v]);
    }, 100);
    return () => clearInterval(id);
  }, [state.isRecording, recorder]);

  const stop = async () => {
    const seconds = recorder.getStatus().durationMillis / 1000;
    await recorder.stop().catch(() => {});
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
    const uri = recorder.uri ?? recorder.getStatus().url;
    if (!uri || seconds < 0.5) {
      toast("短すぎて録れませんでした。もう一度押して話してください", "error");
      return;
    }
    feedback.tap();
    onChange({ uri, mime: Platform.OS === "web" ? "audio/webm" : "audio/mp4", seconds, waveform: downsample(levels.current) });
  };

  // 60 秒で止める
  useEffect(() => {
    if (state.isRecording && state.durationMillis >= VOICE_MAX_SECONDS * 1000) void stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.isRecording, state.durationMillis]);

  const start = async () => {
    setStarting(true);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        toast("マイクを使えません。iPhone の設定 → Noroshi でマイクをオンにしてください", "error");
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      levels.current = [];
      setLive([]);
      await recorder.prepareToRecordAsync();
      recorder.record();
      feedback.tap();
    } catch (e) {
      toast(`録音を始められませんでした（${e instanceof Error ? e.message : String(e)}）`, "error");
    } finally {
      setStarting(false);
    }
  };

  if (value) {
    return (
      <View className="mx-[14px] mb-[10px] gap-[8px] rounded-[18px] border border-line p-[12px]">
        <View className="flex-row items-center gap-[6px]">
          <Icon name="mic" size={15} tone="accent" weight={2.2} />
          <Txt round className="flex-1 text-[14px]">
            声ののろし · {mmss(value.seconds)}
          </Txt>
          <Button size="sm" icon="close" label="録り直す" onPress={() => onChange(null)} />
        </View>
        <VoicePlayer id={`preview:${value.uri}`} voice={{ url: value.uri, duration: value.seconds, waveform: value.waveform.length > 2 ? value.waveform : undefined }} />
      </View>
    );
  }

  const rec = state.isRecording;
  return (
    <View className="mx-[14px] mb-[10px] items-center gap-[10px] rounded-[18px] border border-line px-[12px] py-[16px]">
      <View className="h-[34px] w-full flex-row items-center gap-[10px]">
        {rec ? (
          <Waveform wave={live.length > 0 ? live : [4]} progress={1} height={34} />
        ) : (
          <Txt tone="sub" className="flex-1 text-center text-[13px]">
            押して話しはじめる（{VOICE_MAX_SECONDS} 秒まで）
          </Txt>
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={rec ? "録音を止める" : "録音を始める"}
        disabled={starting}
        onPress={rec ? stop : start}
        className={`h-[64px] w-[64px] items-center justify-center rounded-full ${rec ? "bg-hot" : "bg-accent"}`}
        style={{ opacity: starting ? 0.6 : 1, boxShadow: "0 6px 18px rgba(255,110,60,0.35)" }}
      >
        <Icon name={rec ? "stop" : "mic"} size={28} tone="panel" weight={2.2} />
      </Pressable>
      <Txt tone={rec ? "hot" : "sub"} className="text-[13px] font-bold">
        {rec ? `● ${mmss(state.durationMillis / 1000)} / ${mmss(VOICE_MAX_SECONDS)}` : "声は NIP-A0 の音声メッセージとして上がります"}
      </Txt>
    </View>
  );
}
