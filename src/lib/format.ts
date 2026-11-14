import { nip19 } from "@nostr-dev-kit/ndk";
import { useUserProfilesStore } from "@nostr-dev-kit/react";

import { getLang, t } from "@/i18n";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad2 = (n: number) => String(n).padStart(2, "0");

/** 月日の表示：日本語は 10/16（年つきは 2025/10/16）、英語は Oct 16（年つきは Oct 16, 2025） */
export function monthDayText(date: Date, withYear = false): string {
  if (getLang() === "en") {
    const md = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
    return withYear ? `${md}, ${date.getFullYear()}` : md;
  }
  return withYear ? `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}` : `${date.getMonth() + 1}/${date.getDate()}`;
}

/** 英語の月の短い名前（0〜11）。日本語は「10月」 */
export function monthName(month0: number): string {
  return getLang() === "en" ? (MONTHS[month0] ?? "") : `${month0 + 1}月`; // i18n-ignore（日本語のとき）
}

/** npub1x8…k2q のような短い表示 */
export function shortNpub(pubkey: string): string {
  try {
    const npub = nip19.npubEncode(pubkey);
    return `${npub.slice(0, 7)}…${npub.slice(-3)}`;
  } catch {
    return `${pubkey.slice(0, 6)}…`;
  }
}

export function npubOf(pubkey: string): string {
  try {
    return nip19.npubEncode(pubkey);
  } catch {
    return pubkey;
  }
}

/** いま、3分、2時間、3日、それより前は 10/16。去年より前の投稿は年も出す（2025/10/16。去年と今年の同じ日を見分けられるように）。
 * 英語は now・3m・2h・3d・Oct 16・Oct 16, 2025 */
export function relativeTime(unixSeconds: number | undefined, now = Date.now() / 1000): string {
  if (!unixSeconds) return "";
  const d = Math.max(0, now - unixSeconds);
  if (d < 60) return t("いま");
  if (d < 3600) return t("{n}分", { n: Math.floor(d / 60) });
  if (d < 86400) return t("{n}時間", { n: Math.floor(d / 3600) });
  if (d < 86400 * 7) return t("{n}日", { n: Math.floor(d / 86400) });
  const date = new Date(unixSeconds * 1000);
  return monthDayText(date, date.getFullYear() !== new Date(now * 1000).getFullYear());
}

/** リンクの表示用：https:// を外し、長ければ途中を省く */
export function shortLink(url: string, max = 40): string {
  const s = url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

/** 投稿の下のボタンに出す短い数（2,100 → 2.1k、21,000 → 21k）。狭いボタンで数が「2,1…」と切れないように */
export function compactNumber(n: number): string {
  if (n < 1000) return String(n);
  const [d, unit] = n < 1_000_000 ? [1000, "k"] : [1_000_000, "M"];
  const v = n / d;
  return `${v < 10 ? Math.floor(v * 10) / 10 : Math.floor(v)}${unit}`;
}

/** 名前に使わない文字：制御文字・文字の向きを変える記号（U+202E など）・見えない文字。見せかけで別の名前に見せられないように */
const NAME_JUNK = /[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
const NAME_MAX = 64;

/** 他人が書いた名前・呼び名を、出してよい形にする（見えない文字を消し、空白を 1 つにつめて 64 文字まで） */
export function cleanName(v: string): string {
  const s = v.replace(NAME_JUNK, "").replace(/\s+/g, " ").trim();
  const chars = [...s];
  return chars.length > NAME_MAX ? `${chars.slice(0, NAME_MAX).join("")}…` : s;
}

/** プロフィールの表示名。なければ短い npub */
export function displayName(profile: Record<string, unknown> | undefined | null, pubkey: string): string {
  for (const key of ["displayName", "display_name", "name"]) {
    const v = profile?.[key];
    if (typeof v === "string") {
      const name = cleanName(v);
      if (name) return name;
    }
  }
  return shortNpub(pubkey);
}

/**
 * 64 桁の 16 進数だけの入力か。公開鍵の 16 進数と秘密鍵の 16 進数は見分けられないので、読み取り専用のログインでは受け付けない
 * （秘密鍵を貼ると、それを公開鍵としてリレーに問い合わせ、npub として画面に出してしまう）
 */
export function isHexKey(input: string): boolean {
  return /^[0-9a-f]{64}$/i.test(input.trim().replace(/^nostr:/, ""));
}

/**
 * npub / nprofile / 64桁の hex を公開鍵（hex）にする。読めなければ null。
 * NIP-05（name@domain）は非同期なので src/nostr/actions.ts の resolvePubkey で扱う。
 */
export function pubkeyFromInput(input: string): string | null {
  const s = input.trim().replace(/^nostr:/, "");
  if (/^[0-9a-f]{64}$/i.test(s)) return s.toLowerCase();
  try {
    const decoded = nip19.decode(s);
    if (decoded.type === "npub") return decoded.data;
    if (decoded.type === "nprofile") return decoded.data.pubkey;
  } catch {
    // 読めない形式
  }
  return null;
}

/** 文字列の並びの短いハッシュ（購読し直すかどうかの判定用） */
export function hashList(items: string[]): string {
  let h = 5381;
  for (const s of items) for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${items.length}:${(h >>> 0).toString(36)}`;
}

/** 通知や DM の時刻：今日なら 19:07、昨日なら「昨日」、それより前は 10/16 */
export function clockTime(unixSeconds: number, now = new Date()): string {
  const d = new Date(unixSeconds * 1000);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return t("昨日");
  // 去年より前は年も出す
  return monthDayText(d, d.getFullYear() !== now.getFullYear());
}

/** 2026.10.19 18:02（英語は Oct 19, 2026 18:02） */
export function fullTime(unixSeconds: number | undefined): string {
  if (!unixSeconds) return "";
  const d = new Date(unixSeconds * 1000);
  const p = pad2;
  if (getLang() === "en") return `${monthDayText(d, true)} ${p(d.getHours())}:${p(d.getMinutes())}`;
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** nostr: 参照を読める形にする（nostr:npub1… → @名前（わからなければ @npub1x8…k2q）、nostr:note1… → [引用]） */
export function readable(text: string): string {
  const profiles = useUserProfilesStore.getState().profiles;
  return text.replace(/nostr:((?:npub1|nprofile1|note1|nevent1|naddr1)[02-9ac-hj-np-z]+)/gi, (_m, ref: string) => {
    const pubkey = pubkeyFromInput(ref);
    return pubkey ? `@${displayName(profiles.get(pubkey), pubkey)}` : t("[引用]");
  });
}

/** 本文の冒頭（改行をつめて n 文字まで） */
export function snippet(text: string | undefined, n = 28): string {
  const s = readable(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
