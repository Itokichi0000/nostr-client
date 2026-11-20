// DM（NIP-17）の「既読」と「入力中…」の、計算だけの部分（タグの読み書き・送るかどうか・既読の位置）。
// 部品も NDK も持たない（Node のユニットテスト tests/unit/dmReceipts.test.ts がそのまま読む）。送る・受け取るのは receipts.ts。
//
// しくみ（docs/custom-events.md）：
// - 既読（kind 2781）・入力中（kind 2782）は、DM と同じ封筒（NIP-59 のギフトラップ）の中の rumor で、相手にだけ送る（自分宛ての控えは送らない）
// - 外の封筒には ["k", kind] と NIP-40 の expiration を付ける（通知サーバーが「新しい DM」と知らせないため・リレーに残し続けないため）
// - Noroshi の DM の rumor に ["noroshi-receipts", "read", "typing"] を付けて、対応していることを伝える。
//   相手のいちばん新しいメッセージにこの印がある相手にだけ送る（Noroshi でない相手に、読むたびに封筒を送り続けない）
import { CUSTOM_KINDS, DM_TAGS } from "../customEvents";

export const READ_KIND = CUSTOM_KINDS.dmRead;
export const TYPING_KIND = CUSTOM_KINDS.dmTyping;
export const RECEIPTS_TAG = DM_TAGS.receipts;

/** 外の封筒が消えるまで：既読は 3 日、入力中は 1 分 */
export const READ_EXPIRE_SEC = 3 * 86400;
export const TYPING_EXPIRE_SEC = 60;
/** 既読を送る間（いちばん新しい id だけを、3 秒に 1 回まで） */
export const READ_GAP_MS = 3000;
/** 入力中を送る間（打っているあいだ、5 秒に 1 回まで） */
export const TYPING_GAP_MS = 5000;
/** 受け取った入力中を信じる新しさ（rumor の時刻が、いまから 20 秒以内のものだけ） */
export const TYPING_FRESH_SEC = 20;
/** 受け取った入力中を出しておく長さ（次の知らせが来なければ消す） */
export const TYPING_SHOW_MS = 7000;

const HEX64 = /^[0-9a-f]{64}$/;

/** 対応している機能 */
export type ReceiptCaps = { read: boolean; typing: boolean };

/** DM の rumor に付ける、対応している印（どちらもオフなら付けない） */
export function capsTag(caps: ReceiptCaps): string[] | null {
  if (!caps.read && !caps.typing) return null;
  const tag: string[] = [RECEIPTS_TAG];
  if (caps.read) tag.push("read");
  if (caps.typing) tag.push("typing");
  return tag;
}

/** rumor のタグから、対応している印を読む（印がなければ null。"1" は両方。知らない値は無視する） */
export function readCaps(tags: string[][]): ReceiptCaps | null {
  const tag = tags.find((t) => Array.isArray(t) && t[0] === RECEIPTS_TAG);
  if (!tag) return null;
  const values = tag.slice(1, 6).filter((v) => typeof v === "string");
  if (values.includes("1")) return { read: true, typing: true };
  return { read: values.includes("read"), typing: values.includes("typing") };
}

/** 相手ごとの、対応しているか（相手のいちばん新しいメッセージの印） */
export type SupportEntry = { at: number } & ReceiptCaps;

/** 相手のメッセージが届いたとき：それが前に見たものより新しいときだけ、対応しているかを入れ替える */
export function nextSupport(prev: SupportEntry | undefined, at: number, caps: ReceiptCaps | null): SupportEntry | undefined {
  if (!Number.isFinite(at)) return prev;
  if (prev && at < prev.at) return prev;
  const next: SupportEntry = { at, read: !!caps?.read, typing: !!caps?.typing };
  if (prev && prev.at === next.at && prev.read === next.read && prev.typing === next.typing) return prev;
  return next;
}

/** 既読の rumor の中身（宛先と、最後に読んだ相手のメッセージ） */
export const readRumorTags = (peer: string, messageId: string): string[][] => [
  ["p", peer],
  ["e", messageId],
];

/** 入力中の rumor の中身（宛先だけ） */
export const typingRumorTags = (peer: string): string[][] => [["p", peer]];

/** 外の封筒に足すタグ（k と expiration） */
export function signalWrapTags(kind: number, nowSec: number): string[][] {
  const life = kind === TYPING_KIND ? TYPING_EXPIRE_SEC : READ_EXPIRE_SEC;
  return [
    ["k", String(kind)],
    ["expiration", String(nowSec + life)],
  ];
}

/** 届いた既読を読む：自分宛て（p）で、e が 64 桁の 16 進数のときだけ、読んだメッセージの id を返す */
export function readTarget(tags: string[][], owner: string): string | null {
  if (!tags.some((t) => t[0] === "p" && t[1] === owner)) return null;
  const e = tags.find((t) => t[0] === "e")?.[1];
  return typeof e === "string" && HEX64.test(e) ? e : null;
}

/** 届いた入力中を読む：自分宛てで、rumor の時刻がいまから 20 秒以内（先の時刻も 20 秒まで）のときだけ */
export function typingIsFresh(tags: string[][], owner: string, createdAt: number | undefined, nowSec: number): boolean {
  if (!tags.some((t) => t[0] === "p" && t[1] === owner)) return false;
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) return false;
  return Math.abs(nowSec - createdAt) <= TYPING_FRESH_SEC;
}

/** 既読の位置：相手が読んだ自分のメッセージの id と、その時刻（この端末で知っていたもの。知らなければ既読の rumor の時刻） */
export type ReadMark = { id: string; at: number };

/** 新しい既読を入れるか（前より後ろのメッセージのときだけ進める。戻さない） */
export function nextReadMark(prev: ReadMark | undefined, next: ReadMark): ReadMark | undefined {
  if (!HEX64.test(next.id) || !Number.isFinite(next.at)) return prev;
  if (prev && (prev.id === next.id || next.at < prev.at)) return prev;
  return next;
}

/** このメッセージ（自分の）が、相手に読まれているか */
export function readCovers(mark: ReadMark | undefined, m: { id: string; createdAt: number }): boolean {
  if (!mark) return false;
  return mark.id === m.id || mark.at >= m.createdAt;
}

type Msg = { id: string; sender: string; createdAt: number; status?: string };

/** 一覧（古い順）の中の、その人のいちばん新しいメッセージ（送っている途中・送れなかったものは除く） */
export function latestFrom<M extends Msg>(messages: readonly M[], who: string): M | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.sender === who && !m.status && HEX64.test(m.id)) return m;
  }
  return null;
}

/**
 * 既読を送るか、いつ送るか。送らないなら null、いま送るなら 0、待つならその ms
 * （同じ id は 2 度送らない・前に送ってから 3 秒たっていなければ、たつまで待つ）
 */
export function readSendDelay(id: string, lastSentId: string | undefined, lastSentAtMs: number, nowMs: number): number | null {
  if (!HEX64.test(id) || id === lastSentId) return null;
  const wait = lastSentAtMs + READ_GAP_MS - nowMs;
  return wait > 0 ? wait : 0;
}

/** 入力中を送るか（文を打っていて、前に送ってから 5 秒たったとき） */
export function shouldSendTyping(text: string, lastSentAtMs: number, nowMs: number): boolean {
  if (!text.trim()) return false;
  return nowMs - lastSentAtMs >= TYPING_GAP_MS;
}
