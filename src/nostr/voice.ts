// 声ののろし（NIP-A0 の音声メッセージ）。kind 1222 は新しい投稿、1244 は返信。content は音声ファイルの URL だけ。
// imeta タグに長さ（duration、秒）と波形（waveform、0〜100 の数の並び）が入っていれば使う
import type { NDKEvent, NDKKind } from "@nostr-dev-kit/ndk";

import { isHttpUrl } from "@/lib/openUrl";

export const VOICE_KIND = 1222 as NDKKind;
export const VOICE_REPLY_KIND = 1244 as NDKKind;
/** 録れる長さの上限（NIP-A0 のおすすめは 60 秒まで） */
export const VOICE_MAX_SECONDS = 60;
/** 波形の点の数（imeta に入れる数） */
export const WAVEFORM_POINTS = 48;

export type Voice = { url: string; duration?: number; waveform?: number[] };

export const isVoice = (e: NDKEvent) => e.kind === VOICE_KIND || e.kind === VOICE_REPLY_KIND;

export function readVoice(event: NDKEvent): Voice | null {
  if (!isVoice(event)) return null;
  const url = event.content.trim();
  if (!isHttpUrl(url)) return null;
  const imeta = event.tags.find((t) => t[0] === "imeta" && t.some((v) => v === `url ${url}`)) ?? event.tags.find((t) => t[0] === "imeta");
  const field = (name: string) => imeta?.find((v) => v.startsWith(`${name} `))?.slice(name.length + 1);
  const d = Number(field("duration"));
  const wave = field("waveform")
    ?.split(/\s+/)
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .map((n) => Math.max(0, Math.min(100, n)));
  return { url, duration: Number.isFinite(d) && d > 0 ? d : undefined, waveform: wave && wave.length > 2 ? wave.slice(0, 200) : undefined };
}

/** 波形がないときの、投稿ごとに決まった形（id から作る） */
export function fallbackWave(seed: string, n = WAVEFORM_POINTS): number[] {
  const out: number[] = [];
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  for (let i = 0; i < n; i++) {
    h = (h * 1103515245 + 12345) >>> 0;
    const base = 35 + 30 * Math.sin((i / n) * Math.PI);
    out.push(Math.round(Math.max(8, Math.min(100, base + ((h >> 16) % 40) - 20))));
  }
  return out;
}

/** 録っているあいだの音の大きさ（dB、-160〜0）を 0〜100 にする */
export function levelOf(db: number | undefined): number {
  if (db === undefined || !Number.isFinite(db)) return 0;
  return Math.round(Math.max(0, Math.min(100, ((db + 60) / 60) * 100)));
}

/** 録った音の大きさの並びを、決まった数の点にならす */
export function downsample(levels: number[], n = WAVEFORM_POINTS): number[] {
  if (levels.length === 0) return [];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const from = Math.floor((i * levels.length) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / n));
    const part = levels.slice(from, to);
    out.push(Math.round(part.reduce((a, b) => a + b, 0) / part.length));
  }
  return out;
}

/** 「0:42」 */
export function mmss(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
