// 遊び機能「起動音」（bootSound・初期オフ）：アプリを開いたときに、選んだ短い音を 1 回鳴らす（_layout.tsx に置く）。
// - 鳴らすのは lib/feedback.ts の playSound（設定の「効果音」がオフなら鳴らない。マナーモードでは鳴らない）
// - 1 回の起動で 1 回だけ。アプリが裏から戻ったときは鳴らさない
// - Web（Mac アプリも）は、ページを触る前は音を鳴らせない（ブラウザの決まり）。開いてから 15 秒のうちに最初に触ったときに鳴らし、
//   それより遅ければ鳴らさない（触る前に鳴らそうとすると、ブラウザが断ってエラーになるため、鳴らそうともしない）
// 音は scripts/make-sounds.mjs の合成音（bootChime・bootSmoke・bootBell。docs/credits.md）
import { useEffect } from "react";
import { Platform } from "react-native";

import { playSound } from "@/lib/feedback";
import { isPlayOn } from "@/lib/play/flags";
import { getPlayOpt, usePlayOpt } from "@/lib/play/opts";

export type BootSoundId = "bootChime" | "bootSmoke" | "bootBell";

/** 音の一覧（名前は出すところで t() を通す） */
export const BOOT_SOUNDS: { id: BootSoundId; label: string }[] = [
  { id: "bootChime", label: "チャイム" }, // i18n-ignore
  { id: "bootSmoke", label: "のろし" }, // i18n-ignore
  { id: "bootBell", label: "鐘" }, // i18n-ignore
];

const isBootSound = (v: string): v is BootSoundId => BOOT_SOUNDS.some((s) => s.id === v);

export function useBootSoundChoice(): BootSoundId {
  const v = usePlayOpt<string>("bootSound", "sound", "bootChime");
  return isBootSound(v) ? v : "bootChime";
}

/** Web で、最初に触るのを待つ長さ */
const WEB_WAIT_MS = 15_000;

let played = false;

function ring() {
  if (played) return;
  played = true;
  if (!isPlayOn("bootSound")) return;
  const v = getPlayOpt<string>("bootSound", "sound", "bootChime");
  playSound(isBootSound(v) ? v : "bootChime");
}

export function BootSound() {
  useEffect(() => {
    if (played) return;
    if (Platform.OS !== "web") {
      ring();
      return;
    }
    if (typeof window === "undefined" || !isPlayOn("bootSound")) return;
    const started = Date.now();
    const onFirst = () => {
      stop();
      if (Date.now() - started <= WEB_WAIT_MS) ring();
    };
    const stop = () => {
      window.removeEventListener("pointerdown", onFirst, true);
      window.removeEventListener("keydown", onFirst, true);
      clearTimeout(timer);
    };
    const timer = setTimeout(stop, WEB_WAIT_MS);
    window.addEventListener("pointerdown", onFirst, true);
    window.addEventListener("keydown", onFirst, true);
    return stop;
  }, []);
  return null;
}
