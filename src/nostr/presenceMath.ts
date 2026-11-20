// 今ひま（話しかけて OK）とオンライン：NIP-38 のユーザーステータス（kind 30315）の d タグ noroshi-chat・noroshi-online を読む計算。
// 画面・NDK を持たない（tests/unit/presence.test.ts が Node で読む。@/ の import・react-native を足さない）。
// - 今ひま：本人が「話しかけて OK」を出す。本文はひとこと、決めた時間（expiration）で消える
// - オンライン：設定でオンにした人だけ。アプリを開いているあいだ ONLINE_REFRESH_MS ごとに出し直し、ONLINE_TTL_SEC で消える
// どちらも公開のイベント。expiration のないもの・遠い先のものは信じない（ずっと「いる」に見せかけられないように）

/** 今ひまの d タグ（customEvents.ts の CUSTOM_D.chatStatus と同じ） */
export const CHAT_D = "noroshi-chat";
/** オンラインの d タグ（customEvents.ts の CUSTOM_D.onlineStatus と同じ） */
export const ONLINE_D = "noroshi-online";

/** オンラインが消えるまで（秒）。出し直しが止まれば、これだけたってオフラインになる */
export const ONLINE_TTL_SEC = 10 * 60;
/** オンラインを出し直す間（ミリ秒） */
export const ONLINE_REFRESH_MS = 5 * 60_000;
/** 今ひまのひとことの長さ */
export const MAX_CHAT_TEXT = 60;
/** 今ひまがいちばん長く続く時間（秒）。「今日いっぱい」でもこれを超えない */
const MAX_CHAT_SEC = 26 * 3600;
/** 書かれた時刻が、いまよりこれだけ先なら信じない（時計のずれは 10 分まで） */
const MAX_SKEW_SEC = 10 * 60;

/** 今ひまの長さの選び方 */
export type ChatDuration = "30m" | "1h" | "3h" | "today";
export const CHAT_DURATIONS: ChatDuration[] = ["30m", "1h", "3h", "today"];

/** 読んだ今ひま・オンライン。text が空なら下ろしたもの（新しい空のもので古いものを消すため、空も持つ） */
export type Presence = { pubkey: string; text: string; at: number; expires: number };

type RawEvent = { pubkey: string; content: string; created_at?: number; tags: string[][] };

const HEX64 = /^[0-9a-f]{64}$/;

/** その d タグの今ひま・オンラインを読む。形が合わないものは null */
export function readPresence(e: RawEvent, d: typeof CHAT_D | typeof ONLINE_D, nowSec: number): Presence | null {
  if (!HEX64.test(e.pubkey)) return null;
  const dTag = e.tags.find((t) => t[0] === "d")?.[1];
  if (dTag !== d) return null;
  const at = e.created_at ?? 0;
  if (!Number.isSafeInteger(at) || at <= 0 || at > nowSec + MAX_SKEW_SEC) return null;
  const text = typeof e.content === "string" ? e.content.trim().slice(0, MAX_CHAT_TEXT) : "";
  const raw = e.tags.find((t) => t[0] === "expiration")?.[1];
  const exp = raw && /^\d{1,12}$/.test(raw) ? Number(raw) : 0;
  // 下ろしたもの（空の本文）は、期限がなくてよい
  if (!text) return { pubkey: e.pubkey, text: "", at, expires: 0 };
  const longest = d === ONLINE_D ? ONLINE_TTL_SEC + 60 : MAX_CHAT_SEC;
  if (!exp || exp <= at || exp > at + longest) return null;
  return { pubkey: e.pubkey, text, at, expires: exp };
}

/** いま出ているか（下ろしていない・期限が来ていない） */
export function presenceAlive(p: Presence | undefined, nowSec: number): p is Presence {
  return !!p && !!p.text && p.expires > nowSec;
}

/** 新しいほうだけを残す（同じ人の古いものが遅れて届いても戻さない） */
export function newerPresence(prev: Presence | undefined, next: Presence): boolean {
  return !prev || next.at > prev.at;
}

/** 今ひまの期限（秒）。「今日いっぱい」は端末の時刻の 0 時まで（30 分より短くはしない） */
export function chatUntil(choice: ChatDuration, now: Date): number {
  const sec = Math.floor(now.getTime() / 1000);
  if (choice === "30m") return sec + 30 * 60;
  if (choice === "1h") return sec + 3600;
  if (choice === "3h") return sec + 3 * 3600;
  const end = new Date(now);
  end.setHours(24, 0, 0, 0);
  return Math.min(sec + MAX_CHAT_SEC - 60, Math.max(sec + 30 * 60, Math.floor(end.getTime() / 1000)));
}

/** DM の上の列の 1 人 */
export type PresenceFace = { pubkey: string; chat: Presence | null; online: boolean };

/**
 * DM の上に並べる人：今ひまの人（新しい順）→ オンラインだけの人（新しい順）。
 * allowed で絞る（フォローしている・ミュートしていない人だけ。自分は含めない）
 */
export function presenceFaces(
  chat: Record<string, Presence>,
  online: Record<string, Presence>,
  allowed: (pubkey: string) => boolean,
  nowSec: number,
  max = 30,
): PresenceFace[] {
  const out: PresenceFace[] = [];
  const seen = new Set<string>();
  const chats = Object.values(chat)
    .filter((p) => presenceAlive(p, nowSec) && allowed(p.pubkey))
    .sort((a, b) => b.at - a.at);
  for (const p of chats) {
    if (out.length >= max) return out;
    seen.add(p.pubkey);
    out.push({ pubkey: p.pubkey, chat: p, online: presenceAlive(online[p.pubkey], nowSec) });
  }
  const onl = Object.values(online)
    .filter((p) => !seen.has(p.pubkey) && presenceAlive(p, nowSec) && allowed(p.pubkey))
    .sort((a, b) => b.at - a.at);
  for (const p of onl) {
    if (out.length >= max) break;
    out.push({ pubkey: p.pubkey, chat: null, online: true });
  }
  return out;
}
