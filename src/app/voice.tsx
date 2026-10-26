// 声の投稿・声で返信（NIP-A0）。押して録音、もう一度押して止める（60 秒で自動で止まる）。聞き直してから上げる
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { QuoteCard } from "@/components/note/NoteContent";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { VoicePlayer, Waveform } from "@/components/voice/VoicePlayer";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { uploadMedia } from "@/lib/upload";
import { useNote } from "@/nostr/eventCache";
import { publishVoice, VOICE_MAX_SEC } from "@/nostr/voice";
import { useTheme } from "@/theme/ThemeProvider";

/** 録音の大きさ（dBFS、-60〜0）を 0〜100 にする */
const level = (db: number | undefined) => (db === undefined || !Number.isFinite(db) ? 0 : Math.round(Math.max(0, Math.min(1, (db + 60) / 60)) * 100));

type Take = { uri: string; duration: number; wave: number[] };

export default function VoiceScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ reply?: string }>();
  const replyTo = useNote(params.reply);
  const mediaServer = usePrefs((s) => s.mediaServer);
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const state = useAudioRecorderState(recorder, 100);
  const wave = useRef<number[]>([]);
  const [live, setLive] = useState<number[]>([]);
  const [take, setTake] = useState<Take | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const recording = state.isRecording;
  const sec = Math.floor(state.durationMillis / 1000);

  // 録音中の大きさを集めて波形にする
  useEffect(() => {
    if (!recording) return;
    wave.current.push(level(state.metering));
    setLive(wave.current.slice(-40));
  }, [recording, state.metering, state.durationMillis]);

  const stop = async () => {
    try {
      await recorder.stop();
    } catch {
      // 止まっていた
    }
    setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    const uri = recorder.uri;
    if (!uri) {
      toast("録音できませんでした", "error");
      return;
    }
    setTake({ uri, duration: Math.max(1, state.durationMillis / 1000), wave: [...wave.current] });
  };

  // 60 秒で止める
  const stopRef = useRef(stop);
  useEffect(() => {
    stopRef.current = stop;
  });
  useEffect(() => {
    if (recording && sec >= VOICE_MAX_SEC) void stopRef.current();
  }, [recording, sec]);

  const start = async () => {
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        toast("マイクを使う許可がありません。設定で許可してください", "error");
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      wave.current = [];
      setLive([]);
      setTake(null);
      await recorder.prepareToRecordAsync();
      recorder.record();
      feedback.tap();
    } catch (e) {
      toast(e instanceof Error ? `録音を始められませんでした（${e.message}）` : "録音を始められませんでした", "error");
    }
  };

  const shown = recording ? sec : take ? Math.round(take.duration) : 0;

  const send = async () => {
    if (!take) return;
    setBusy("声を置いています…");
    try {
      // Web 版は録音の形式がブラウザごとに違う（Chrome は webm、Safari は mp4）。iPhone 版は m4a
      const mime =
        Platform.OS === "web" ? ((await (await fetch(take.uri)).blob()).type.split(";")[0] || "audio/webm") : "audio/mp4";
      const up = await uploadMedia({ uri: take.uri, mime }, mediaServer);
      setBusy("声を上げています…");
      await publishVoice(up, take.duration, take.wave, replyTo ?? undefined);
      feedback.sent();
      toast(replyTo ? "声で返信しました" : "声を上げました");
      goBack();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };

  if (params.reply && !replyTo)
    return (
      <ScreenFrame>
        <Window title="声で返信" onClose={goBack}>
          <View className="flex-1 items-center justify-center">
            <Txt tone="sub">返信先を読み込んでいます…</Txt>
          </View>
        </Window>
      </ScreenFrame>
    );

  return (
    <ScreenFrame>
      <Window title={params.reply ? "声で返信" : "声を上げる"} onClose={goBack}>
        <View className="flex-1 gap-[16px] p-[16px]">
          {replyTo ? <QuoteCard id={replyTo.id} depth={0} /> : null}
          <Txt tone="sub" className="text-[12.5px] leading-[19px]">
            押して話し、もう一度押して止めます（{VOICE_MAX_SEC} 秒まで）。聞き直してから上げられます。声の投稿（NIP-A0）に対応したクライアントで聞けます
          </Txt>
          <View className="flex-1 items-center justify-center gap-[18px]">
            {take && !recording ? (
              <View className="self-stretch">
                <VoicePlayer info={{ url: take.uri, duration: take.duration, waveform: take.wave }} />
              </View>
            ) : (
              <View className="h-[40px] flex-row items-center self-stretch px-[20px]">
                <Waveform values={live.length > 0 ? live : Array.from({ length: 40 }, () => 4)} progress={1} color={recording ? colors.hot : colors.line} dim={colors.line} />
              </View>
            )}
            <Txt round className="text-[28px]" tone={recording ? "hot" : "fg"}>
              {Math.floor(shown / 60)}:{String(shown % 60).padStart(2, "0")}
            </Txt>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={recording ? "録音を止める" : take ? "録り直す" : "録音を始める"}
              disabled={!!busy}
              onPress={() => void (recording ? stop() : start())}
              className={`h-[86px] w-[86px] items-center justify-center rounded-full ${recording ? "bg-hot" : "bg-accent"}`}
              style={{ boxShadow: `0 6px 18px ${recording ? colors.hot : colors.accent}55` }}
            >
              <Icon name={recording ? "stop" : "mic"} size={34} tone="panel" />
            </Pressable>
            <Txt tone="sub" className="text-[12px]">
              {recording ? "録音中…" : take ? "押すと録り直します" : "押して話す"}
            </Txt>
          </View>
          <Button variant="primary" size="lg" icon="send" label={busy ?? (replyTo ? "声で返信する" : "声を上げる")} disabled={!take || recording || !!busy} onPress={() => void send()} />
        </View>
      </Window>
    </ScreenFrame>
  );
}
