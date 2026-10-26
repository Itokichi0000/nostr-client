// 声の投稿（NIP-A0）：録音した音声ファイルを Blossom に置き、その URL を本文にして上げる。
//   - 声の投稿：kind 1222
//   - 声で返信：kind 1244（NIP-22 の書き方。E / K / P に根、e / k / p に返信先）
//   - imeta タグに、波形（waveform：0〜100 の数を空白でつなぐ）と長さ（duration：秒）
import { NDKEvent, type NDKKind } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { signEvent } from "./signers";
import { bumpStats, markCounted } from "./stats";

export const VOICE_KIND = 1222 as NDKKind;
export const VOICE_REPLY_KIND = 1244 as NDKKind;
/** NIP-A0 のおすすめに合わせて、1 つの声は 60 秒まで */
export const VOICE_MAX_SEC = 60;

export const isVoice = (e: { kind?: number }) => e.kind === VOICE_KIND || e.kind === VOICE_REPLY_KIND;

export type VoiceInfo = { url: string; mime?: string; duration?: number; waveform?: number[] };

/** 声の投稿から、音声の URL・長さ・波形を読む（https だけ。開発・確認のときの同じパソコンのサーバーは http も） */
export function parseVoice(e: { content: string; tags: string[][] }): VoiceInfo | null {
  const url = e.content.trim().split(/\s+/)[0] ?? "";
  if (!/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/.test(url)) return null;
  const imeta = e.tags.find((t) => t[0] === "imeta" && t.some((v) => v === `url ${url}`)) ?? e.tags.find((t) => t[0] === "imeta");
  const field = (k: string) => imeta?.find((v) => v.startsWith(`${k} `))?.slice(k.length + 1);
  const duration = Number(field("duration"));
  const waveform = field("waveform")
    ?.split(/\s+/)
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .map((n) => Math.max(0, Math.min(100, n)))
    .slice(0, 200);
  return { url, mime: field("m"), duration: Number.isFinite(duration) && duration > 0 ? duration : undefined, waveform: waveform?.length ? waveform : undefined };
}

/** 波形を n 本にならす */
export function resample(values: number[], n: number): number[] {
  if (values.length === 0) return [];
  if (values.length <= n) return values;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * values.length) / n);
    const b = Math.max(a + 1, Math.floor(((i + 1) * values.length) / n));
    const slice = values.slice(a, b);
    out.push(Math.round(slice.reduce((x, y) => x + y, 0) / slice.length));
  }
  return out;
}

/** 返信先から、NIP-22 の根（E / K / P）と返信先（e / k / p）のタグを作る */
function voiceReplyTags(parent: NDKEvent): string[][] {
  const relay = parent.relay?.url ?? "";
  // 返信先が NIP-22 の返信（1244・1111 など）なら、その根を引き継ぐ。そうでなければ返信先が根
  const E = parent.tags.find((t) => t[0] === "E" && t[1]);
  const root = E
    ? {
        id: E[1],
        relay: E[2] ?? "",
        kind: parent.tags.find((t) => t[0] === "K")?.[1] ?? "1",
        pubkey: parent.tags.find((t) => t[0] === "P")?.[1] ?? E[3] ?? "",
      }
    : { id: parent.id, relay, kind: String(parent.kind ?? 1), pubkey: parent.pubkey };
  const tags: string[][] = [
    ["E", root.id, root.relay, root.pubkey],
    ["K", root.kind],
  ];
  if (root.pubkey) tags.push(["P", root.pubkey]);
  tags.push(["e", parent.id, relay, parent.pubkey], ["k", String(parent.kind ?? 1)], ["p", parent.pubkey]);
  return tags;
}

/** 声を上げる（返信先があれば声で返信） */
export async function publishVoice(
  media: { url: string; mime: string; sha256: string; size: number },
  duration: number,
  waveform: number[],
  replyTo?: NDKEvent,
): Promise<NDKEvent> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const imeta = ["imeta", `url ${media.url}`, `m ${media.mime}`, `x ${media.sha256}`, `size ${media.size}`, `duration ${Math.max(1, Math.round(duration))}`];
  if (waveform.length > 0) imeta.push(`waveform ${resample(waveform, 50).join(" ")}`);
  const tags: string[][] = [imeta, ["alt", "声の投稿（NIP-A0）"]];
  if (replyTo) tags.push(...voiceReplyTags(replyTo));
  const ev = new NDKEvent(ndk, { kind: replyTo ? VOICE_REPLY_KIND : VOICE_KIND, content: media.url, tags });
  await signEvent(ev);
  if (replyTo) markCounted(ev.id);
  await publishFast(ev);
  if (replyTo) bumpStats(replyTo.id, (s) => ({ ...s, replies: s.replies + 1 }));
  return ev;
}
