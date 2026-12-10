// 開発用：金額だけ読める形のダミー BOLT11（支払いには使えない）
import { bech32 } from "@scure/base";

function toWords(num, len) {
  const out = [];
  for (let i = len - 1; i >= 0; i--) out.push(Math.floor(num / 2 ** (5 * i)) % 32);
  return out;
}

function tagged(code, words) {
  return [code, ...toWords(words.length, 2), ...words];
}

/**
 * sats → "lnbc21u…" のような請求書文字列。paymentHash（32 バイト）を渡すと、それを payment_hash に入れる。
 * descriptionHash（32 バイト）を渡すと、文の代わりに description_hash を入れる（Zap の請求書は、Zap リクエストの文字列の
 * SHA-256 を持つ。NIP-57 付録 B。アプリは合わない請求書を払わない）
 */
export function fakeBolt11(sats, timestamp = Math.floor(Date.now() / 1000), paymentHash, descriptionHash) {
  const msat = sats * 1000;
  // 単位 n = 100 msat
  const hrp = msat % 100_000 === 0 ? `lnbc${msat / 100_000}u` : `lnbc${msat / 100}n`;
  const P = 1; // payment hash
  const D = 13; // description
  const hash = paymentHash ? bech32.toWords(paymentHash) : new Array(52).fill(0);
  const H = 23; // description_hash
  const desc = descriptionHash ? tagged(H, bech32.toWords(descriptionHash)) : tagged(D, bech32.toWords(new TextEncoder().encode("dev zap")));
  const words = [...toWords(timestamp, 7), ...tagged(P, hash), ...desc, ...new Array(104).fill(0)];
  return bech32.encode(hrp, words, 2048);
}
