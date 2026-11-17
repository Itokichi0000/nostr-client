// 描く過程の再生：絵（PNG）を取ってきて、中の線のデータを読む。取りに行くのは、見る人が「描くところ」を押したときだけ
// （絵そのものは、もう投稿の中で読み込んでいる URL）。ほかの人が置いたファイルなので、大きさ・時間・形に上限を付ける
import { isMediaUrl } from "@/lib/mediaUrl";
import { timeoutSignal } from "@/lib/safeFetch";
import type { Stroke } from "./ink";
import { strokesFromPng } from "./strokeData";

/** 読む絵の大きさの上限（1024 四方の PNG と線のデータで、ふつうは数百 KB） */
const MAX_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

export type Replay = { paper: string; strokes: Stroke[] };

/** 読んだ結果を少しだけ覚える（もう一度開いたときに取り直さない）。null は「線のデータがない絵」 */
const cache = new Map<string, Replay | null>();
const MAX_CACHE = 8;

/** 線のデータを読む。入っていなければ null。取れない・大きすぎるときは投げる */
export async function loadStrokes(url: string): Promise<Replay | null> {
  if (!isMediaUrl(url)) throw new Error("bad url");
  const have = cache.get(url);
  if (have !== undefined) return have;
  const res = await fetch(url, { signal: timeoutSignal(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`status ${res.status}`);
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > MAX_BYTES) throw new Error("too large");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error("too large");
  const replay = strokesFromPng(bytes);
  cache.set(url, replay);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string);
  return replay;
}
