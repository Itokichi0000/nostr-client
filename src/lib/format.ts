import { nip19 } from "@nostr-dev-kit/ndk";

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

/** 3m、12m、2h、3d、それより前は 10/16 */
export function relativeTime(unixSeconds: number | undefined, now = Date.now() / 1000): string {
  if (!unixSeconds) return "";
  const d = Math.max(0, now - unixSeconds);
  if (d < 60) return "now";
  if (d < 3600) return `${Math.floor(d / 60)}m`;
  if (d < 86400) return `${Math.floor(d / 3600)}h`;
  if (d < 86400 * 7) return `${Math.floor(d / 86400)}d`;
  const date = new Date(unixSeconds * 1000);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

/** プロフィールの表示名。なければ短い npub */
export function displayName(profile: Record<string, unknown> | undefined | null, pubkey: string): string {
  for (const key of ["displayName", "display_name", "name"]) {
    const v = profile?.[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return shortNpub(pubkey);
}

/**
 * npub / nprofile / 64桁の hex を公開鍵（hex）にする。読めなければ null。
 * NIP-05（name@domain）は非同期なので src/nostr/resolve.ts で扱う。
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
