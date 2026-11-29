// LNURL（古い形の Lightning アドレス lud06・LNURL-pay の返事・請求書）の確かめ。画面・ネットにはふれない
// （tests/unit/lnurl.test.ts が確かめる。i18n も読まない）
//
// ・lud06：「lnurl1…」の bech32 を、中の URL に戻す（チェックサムも見る）。前は戻さずに「確かめられない」として通していた
// ・minSendable / maxSendable：相手のサーバーが受け付ける額（ミリサトシ）。外れた額では請求書を頼まない
// ・請求書の description_hash：Zap（NIP-57）の請求書は、送った Zap リクエスト（kind 9734）の文字列の SHA-256 を持つ。
//   違えば、相手のサーバー（か、乗っ取った人）が別の請求書を返したので払わない
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { decode } from "light-bolt11-decoder";

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i];
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

/**
 * lud06（「lnurl1…」。頭に「lightning:」があってもよい）を URL に戻す。bech32 として読めない・チェックサムが合わない・
 * 文字が読めないものは null（https かどうか・家の中を指していないかは、呼ぶ側が見る）
 */
export function decodeLud06(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let s = input.trim().replace(/^lightning:/i, "");
  if (s.length < 12 || s.length > 2000) return null;
  // 大文字と小文字が混ざったものは bech32 ではない
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return null;
  s = s.toLowerCase();
  const sep = s.lastIndexOf("1");
  if (s.slice(0, sep) !== "lnurl" || s.length - sep - 1 < 7) return null;
  const data: number[] = [];
  for (const c of s.slice(sep + 1)) {
    const v = CHARSET.indexOf(c);
    if (v < 0) return null;
    data.push(v);
  }
  if (polymod([...hrpExpand("lnurl"), ...data]) !== 1) return null;
  // 5 ビットずつを 8 ビットずつに
  let acc = 0;
  let bits = 0;
  const bytes: number[] = [];
  for (const w of data.slice(0, -6)) {
    acc = ((acc << 5) | w) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  // 余りのビットは 4 ビットまでで、0 でなければならない
  if (bits >= 5 || (acc & ((1 << bits) - 1)) !== 0) return null;
  try {
    // UTF-8 として読む（壊れた文字なら投げる）。iPhone の Hermes に TextDecoder がないことがあるので使わない
    return decodeURIComponent(bytes.map((b) => "%" + b.toString(16).padStart(2, "0")).join(""));
  } catch {
    return null;
  }
}

/**
 * 頼む額（ミリサトシ）が、LNURL の返事の minSendable〜maxSendable の中か。外れていれば "low" / "high"、中なら null。
 * 書いていない・読めない上限下限は見ない（それでも請求書の額はぴったりかを別に確かめる）
 */
export function sendableProblem(spec: { minSendable?: unknown; maxSendable?: unknown } | null | undefined, msat: number): "low" | "high" | null {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : typeof v === "string" && /^\d{1,18}$/.test(v) ? Number(v) : undefined);
  const min = num(spec?.minSendable);
  const max = num(spec?.maxSendable);
  if (min !== undefined && msat < min) return "low";
  if (max !== undefined && msat > max) return "high";
  return null;
}

/**
 * 請求書（bolt11）が、この説明の文字列のためのものか。description_hash があればそれが文字列の SHA-256 と同じか、
 * なければ description がその文字列と同じか。読めない請求書・どちらもない請求書は false
 */
export function invoiceDescribes(pr: string, description: string): boolean {
  try {
    const sections = decode(pr.trim().toLowerCase().replace(/^lightning:/, "")).sections as { name: string; value?: unknown }[];
    const hash = sections.find((s) => s.name === "description_hash")?.value;
    if (typeof hash === "string" && hash) return hash.toLowerCase() === bytesToHex(sha256(utf8ToBytes(description)));
    const text = sections.find((s) => s.name === "description")?.value;
    return typeof text === "string" && text === description;
  } catch {
    return false;
  }
}
