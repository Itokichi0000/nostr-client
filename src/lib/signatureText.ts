// 署名（投稿の最後に付ける、小さな手描きの絵）を、投稿の本文とタグに足す。画面の部品・保存の部品を持たない
// （tests/unit/signature.test.ts が Node で読む）。
// 形：ふつうの画像つきの投稿と同じ（本文の最後に絵の URL、NIP-92 の imeta）。独自のタグは使わない
import { THREAD_CHUNK } from "./thread";

/** 置いた署名の絵 */
export type Signature = { url: string; sha256?: string; size?: number; width?: number; height?: number };

const HEX64 = /^[0-9a-f]{64}$/;
const positiveInt = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= max;

/** 保存してあった値を確かめる（形のおかしいものは null） */
export function cleanSignature(raw: unknown): Signature | null {
  if (!raw || typeof raw !== "object") return null;
  const { url, sha256, size, width, height } = raw as Record<string, unknown>;
  // 空白・改行の入った URL は、本文に足すと別のものに読まれる
  if (typeof url !== "string" || url.length > 2000 || !/^https?:\/\/\S+$/.test(url)) return null;
  const out: Signature = { url };
  if (typeof sha256 === "string" && HEX64.test(sha256)) out.sha256 = sha256;
  if (positiveInt(size, 50_000_000)) out.size = size;
  if (positiveInt(width, 20_000) && positiveInt(height, 20_000)) {
    out.width = width;
    out.height = height;
  }
  return out;
}

/** 署名の絵の imeta タグ（NIP-92）。わかっている項目だけを書く */
export function signatureImeta(sig: Signature, alt: string): string[] {
  const tag = ["imeta", `url ${sig.url}`, "m image/png"];
  if (sig.sha256) tag.push(`x ${sig.sha256}`);
  if (sig.size) tag.push(`size ${sig.size}`);
  if (sig.width && sig.height) tag.push(`dim ${sig.width}x${sig.height}`);
  const label = alt.trim().replace(/\s+/g, " ");
  if (label) tag.push(`alt ${label}`);
  return tag;
}

/**
 * 本文の最後に署名の絵の URL を足し、imeta タグを付ける。次のときは何もしない：
 * - もう本文に入っている（2 回付けない）
 * - 連投に分けられる長さ（分けると最後の投稿に付いてしまうので、長い投稿には付けない）
 */
export function withSignature<T extends { text: string; tags: string[][] }>(draft: T, sig: Signature, alt: string): T {
  if (draft.text.includes(sig.url)) return draft;
  if ([...draft.text].length > THREAD_CHUNK) return draft;
  const body = draft.text.trimEnd();
  return { ...draft, text: body ? `${body}\n${sig.url}` : sig.url, tags: [...draft.tags, signatureImeta(sig, alt)] };
}
