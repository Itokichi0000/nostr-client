// 署名の確かめを、少しずつ（1 回 8 ミリ秒まで）に分けて行う。
// NDK はふだん、届いたイベントを 1 件ずつその場で確かめるので、たくさん届くと画面が固まっていた。
// ここに任せると、NDK はイベントを先に画面へ渡し、確かめは後ろで進める（偽の署名なら、そのリレーを NDK が信用しなくなる）。
// 確かめそのものは nostr-tools（NDK と同じ @noble の実装）に任せ、自前の暗号処理はしない
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { verifyEvent, type NostrEvent } from "nostr-tools/pure";

type Job = { raw: NostrEvent; resolve: (ok: boolean) => void };

const SLICE_MS = 8;
const queue: Job[] = [];
let scheduled = false;

function pump() {
  const start = Date.now();
  while (queue.length > 0 && Date.now() - start < SLICE_MS) {
    const job = queue.shift()!;
    let ok = false;
    try {
      ok = verifyEvent(job.raw);
    } catch {
      ok = false;
    }
    job.resolve(ok);
  }
  if (queue.length > 0) setTimeout(pump, 0);
  else scheduled = false;
}

/** NDK の signatureVerificationFunction に渡す */
export function verifyInSlices(event: NDKEvent): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    queue.push({ raw: event.rawEvent() as NostrEvent, resolve });
    if (!scheduled) {
      scheduled = true;
      setTimeout(pump, 0);
    }
  });
}
