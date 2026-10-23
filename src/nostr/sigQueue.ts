// 署名の確かめを、少しずつ（1 回 8 ミリ秒まで）に分けて行う。
// NDK はふだん、届いたイベントを 1 件ずつその場で確かめるので、たくさん届くと画面が固まっていた。
// ここに任せると、NDK はイベントを先に画面へ渡し、確かめは後ろで進める（偽の署名なら、そのリレーを NDK が信用しなくなる）。
// 確かめそのものは nostr-tools（NDK と同じ @noble の実装）に任せ、自前の暗号処理はしない
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { getEventHash, verifyEvent, type NostrEvent } from "nostr-tools/pure";

type Job = { raw: NostrEvent; resolve: (ok: boolean) => void };

const SLICE_MS = 8;
const queue: Job[] = [];
let scheduled = false;

/** 重さの記録（diagnostics.ts）が読む数：確かめた数・かかった時間・覚えていた結果を使った数 */
export const verifyCounters = { verified: 0, ms: 0, reused: 0 };
export const verifyQueueLength = () => queue.length;

function pump() {
  const start = Date.now();
  while (queue.length > 0 && Date.now() - start < SLICE_MS) {
    const job = queue.shift()!;
    let ok = false;
    const t0 = performance.now();
    try {
      ok = verifyEvent(job.raw);
    } catch {
      ok = false;
    }
    verifyCounters.verified += 1;
    verifyCounters.ms += performance.now() - t0;
    job.resolve(ok);
  }
  if (queue.length > 0) setTimeout(pump, 0);
  else scheduled = false;
}

/**
 * 確かめた結果（id → 署名と結果）。同じイベントは、いくつものリレー・いくつもの購読から何度も届く。
 * NDK は購読ごとにしか重ならないようにしておらず、覚えておく数も少ない（1000 件・1 分）うえ、
 * 後回しで確かめている間に届いた同じイベントはまた確かめるので、公開リレーでは同じ署名を何度も確かめていた（CPU の 2 割近く）
 */
const MAX_KNOWN = 20_000;
const known = new Map<string, { sig: string; ok: boolean }>();
/** 確かめている途中のもの（id と署名ごと） */
const inflight = new Map<string, Promise<boolean>>();

function remember(id: string, sig: string, ok: boolean) {
  known.delete(id);
  known.set(id, { sig, ok });
  if (known.size > MAX_KNOWN) known.delete(known.keys().next().value!);
}

/**
 * 前に確かめた結果を使ってよいか：同じ id・同じ署名で、中身から計算した id も同じとき（中身だけ変えた偽物を通さない）。
 * id の計算（ハッシュ）は署名の確かめよりずっと軽い
 */
const sameContent = (raw: NostrEvent) => {
  try {
    return getEventHash(raw) === raw.id;
  } catch {
    return false;
  }
};

/** NDK の signatureVerificationFunction に渡す */
export function verifyInSlices(event: NDKEvent): Promise<boolean> {
  const raw = event.rawEvent() as NostrEvent;
  const hit = raw.id ? known.get(raw.id) : undefined;
  if (hit && hit.sig === raw.sig) {
    verifyCounters.reused += 1;
    return Promise.resolve(hit.ok && sameContent(raw));
  }
  const key = `${raw.id}:${raw.sig}`;
  const pending = inflight.get(key);
  if (pending) {
    verifyCounters.reused += 1;
    return pending.then((ok) => ok && sameContent(raw));
  }
  const job = new Promise<boolean>((resolve) => {
    queue.push({ raw, resolve });
    if (!scheduled) {
      scheduled = true;
      setTimeout(pump, 0);
    }
  }).then((ok) => {
    inflight.delete(key);
    if (raw.id && raw.sig) remember(raw.id, raw.sig, ok);
    return ok;
  });
  inflight.set(key, job);
  return job;
}

/** 署名が偽物だとわかったイベント（表示や土台に使わない） */
const forged = new Set<string>();
export function markForged(id: string) {
  forged.add(id);
}
export function isForged(id: string): boolean {
  return forged.has(id);
}

/**
 * このイベントを信じてよいか（署名が本物か）。NDK は確かめを後回しにして先に画面へ渡すので、
 * フォロー一覧・ミュート一覧の土台にする前や、DM を復号する前には、これで確かめてから使う
 */
export async function verified(event: NDKEvent): Promise<boolean> {
  if (!event.id || !event.sig || forged.has(event.id)) return false;
  if (event.signatureVerified === true) return true;
  const ok = await verifyInSlices(event);
  if (!ok) forged.add(event.id);
  return ok;
}
