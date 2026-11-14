// ライトニングの請求書（BOLT11）の期限。請求書には「作った時刻」と「何秒で切れるか」（書いていなければ 1 時間）が入っている。
// 投稿に貼られた請求書のカードに「あと 23 分」「期限切れ」を出す（切れた請求書は払えない。Amethyst v1.21 と同じ）
import { decode } from "light-bolt11-decoder";

import { onMemoryPressure } from "./memoryTrim";
import { t } from "@/i18n";

/** 書いていないときの期限（BOLT11 の決まり） */
const DEFAULT_EXPIRY_SEC = 3600;

/** 読んだ結果（同じ請求書を何度も読まない） */
const cache = new Map<string, number | null>();
const MAX_CACHE = 200;
onMemoryPressure((level) => {
  if (level === "hard") cache.clear();
});

/** 期限の時刻（UNIX 秒）。読めなければ undefined */
export function invoiceExpiresAt(pr: string): number | undefined {
  const key = pr.trim().toLowerCase().replace(/^lightning:/, "");
  const known = cache.get(key);
  if (known !== undefined) return known ?? undefined;
  let at: number | null = null;
  try {
    const sections = decode(key).sections as { name: string; value?: unknown }[];
    const ts = sections.find((s) => s.name === "timestamp")?.value;
    const exp = sections.find((s) => s.name === "expiry")?.value;
    if (typeof ts === "number" && ts > 0) at = ts + (typeof exp === "number" && exp > 0 ? exp : DEFAULT_EXPIRY_SEC);
  } catch {
    at = null;
  }
  cache.set(key, at);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string);
  return at ?? undefined;
}

/** 「あと 23 分」「あと 2 時間」「あと 3 日」「期限切れ」 */
export function expiryLabel(at: number, now: number): { text: string; expired: boolean } {
  const left = at - now;
  if (left <= 0) return { text: t("期限切れ"), expired: true };
  if (left < 3600) return { text: t("あと {n} 分", { n: Math.max(1, Math.floor(left / 60)) }), expired: false };
  if (left < 86400) return { text: t("あと {n} 時間", { n: Math.floor(left / 3600) }), expired: false };
  return { text: t("あと {n} 日", { n: Math.floor(left / 86400) }), expired: false };
}
