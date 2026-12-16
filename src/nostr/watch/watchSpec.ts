// Apple Watch 版（docs/watch-app.md・CLAUDE.md 10-124 章）とやり取りする形。画面も保存も持たない計算だけ（ユニットテスト tests/unit/watchSpec.test.ts）。
//
// iPhone → ウォッチ：通知の一覧（WatchPayload）を JSON にして WCSession の applicationContext で送る（最新の 1 つだけが届けばよい）。
// ウォッチ → iPhone：返信・リアクションの頼み（WatchRequest）。ウォッチは Nostr のイベントを組み立てず、「どの投稿に・何を返すか」だけを送る。
//   署名と送信は iPhone の今までの処理（actions.ts の publishNote・reactTo）が行う。秘密鍵はウォッチに渡さない。
// iPhone → ウォッチ：頼みの結果（WatchResult）。頼みの id で結びつける。
//
// ウォッチから届くものは、形・長さ・宛先（いま送ってある一覧の投稿か）を確かめてから使う。

/** 形の版。変えるときはウォッチ側（targets/watch/Models.swift）の `version` もそろえる */
export const WATCH_VERSION = 1;
/** ウォッチに送る通知の数の上限（設計書：最大 50 件） */
export const WATCH_MAX_ITEMS = 50;
/** 本文は先頭 500 文字まで（applicationContext を小さく保つ） */
export const WATCH_MAX_TEXT = 500;
/** 返信先・リアクション先の自分の投稿は先頭 80 文字まで */
export const WATCH_MAX_SNIPPET = 80;
/** ウォッチから届く返信の長さの上限 */
export const WATCH_MAX_REPLY = 500;
/** リアクションの長さの上限（絵文字 1 つ、または「+」） */
export const WATCH_MAX_REACTION = 16;
/** 済ませた頼みの id を覚えておく数（同じ頼みが 2 回届いても、署名・送信は 1 回だけ） */
export const WATCH_DONE_KEEP = 200;

/** ウォッチの一覧に出す通知の種類（それ以外の通知はウォッチには送らない） */
export type WatchKind = "mention" | "reply" | "quote" | "like" | "zap" | "repost";
const KINDS: ReadonlySet<string> = new Set<WatchKind>(["mention", "reply", "quote", "like", "zap", "repost"]);
/** ウォッチから返信・リアクションできる種類（相手の投稿があるもの） */
const ANSWERABLE: ReadonlySet<WatchKind> = new Set<WatchKind>(["mention", "reply", "quote"]);

export type WatchItem = {
  /** 一覧の key（通知の key と同じ） */
  key: string;
  kind: WatchKind;
  /** 時刻（unix 秒） */
  at: number;
  /** 相手（いいねは何人かまとめて来るので、先頭の人） */
  actor: string;
  /** 相手の表示名 */
  name: string;
  /** 相手のアイコンの URL（https のものだけ。Tor を使っているときは送らない） */
  picture?: string;
  /** ほかにも同じ反応をした人の数（いいねをまとめたとき） */
  others?: number;
  /** 本文（返信・メンションの本文、Zap のコメント、リアクションの絵文字） */
  text?: string;
  /** 反応された自分の投稿の先頭 */
  snippet?: string;
  sats?: number;
  /** 返信・リアクションできるときの宛先の投稿の id（64 桁の 16 進数） */
  replyTo?: string;
  unread: boolean;
};

export type WatchPayload = {
  v: number;
  /** 作った時刻（unix 秒） */
  at: number;
  /** ログイン中か（していなければ一覧は空） */
  signedIn: boolean;
  /** 署名できるか（読み取り専用なら、ウォッチの返信ボタンを出さない） */
  canSign: boolean;
  unread: number;
  items: WatchItem[];
  /** 定型文（返信画面の候補） */
  quick: string[];
  /** リアクションの候補（「+」はいいね） */
  reactions: string[];
};

export type WatchRequest = {
  v: number;
  /** 頼みの id（二重送信を防ぐ。ウォッチが作る UUID） */
  id: string;
  action: "reply" | "react";
  /** 宛先の投稿の id */
  target: string;
  /** 返信の本文、またはリアクションの絵文字 */
  text: string;
  /** ウォッチで作った時刻（unix 秒） */
  at: number;
};

export type WatchResultStatus = "sent" | "failed" | "waiting";
export type WatchResult = { v: number; id: string; status: WatchResultStatus; error?: string };

/** 定型文の初期値 */
// i18n-ignore（訳は watchSync.native.ts が t() でする）
export const DEFAULT_QUICK_REPLIES = ["ありがとう！", "なるほど", "あとで見ます", "いいね👍"];
/** リアクションの候補の初期値（「+」はいいね） */
export const DEFAULT_REACTIONS = ["+", "🔥", "😂", "🙏", "👀", "⚡"];

/** 通知（alerts.ts の AlertItem のうち、ここで使う部分） */
export type AlertLike = {
  key: string;
  type: string;
  createdAt: number;
  actors: string[];
  targetId?: string;
  openId?: string;
  text?: string;
  sats?: number;
  reactions?: { label: string; url?: string }[];
};

export type ProfileLookup = (pubkey: string) => { name: string; picture?: string };

const HEX64 = /^[0-9a-f]{64}$/;
const REQUEST_ID = /^[0-9A-Za-z-]{8,64}$/;

/** 見えない文字・向きを変える記号を除いて、長さで切る（ウォッチの小さな画面に他人の文をそのまま出さない） */
export function clip(text: string | undefined, max: number): string | undefined {
  if (!text) return undefined;
  const cleaned = text
    // 向きを変える記号・幅のない文字（ZWJ は絵文字に要るので残す）
    .replace(/[‪-‮⁦-⁩​‌‎‏﻿]/g, "")
    // nostr:npub1… などは長いので短くする
    .replace(/nostr:(npub1|nprofile1|note1|nevent1|naddr1)[0-9a-z]{8,}/g, (_m, p: string) => `${p}…`)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!cleaned) return undefined;
  const chars = [...cleaned];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : cleaned;
}

/** ウォッチの画像として渡してよい URL か（https だけ。長すぎるもの・家の中を指すものは渡さない） */
export function safePicture(url: string | undefined): string | undefined {
  if (!url || url.length > 500) return undefined;
  const m = /^https:\/\/([^/?#:@]+)(?::\d+)?(?:[/?#]|$)/i.exec(url);
  if (!m) return undefined;
  const host = m[1].toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".onion") || /^[\d.]+$/.test(host) || host.includes("[")) return undefined;
  return url;
}

/**
 * 通知の一覧から、ウォッチに送る形を作る。
 * silenced：一覧に出さない通知（ミュート・切った会話など。alerts.ts の alertSilenced）
 * snippetOf：自分の投稿の本文（端末に覚えているものだけ）
 * pictures：アイコンの URL を送るか（Tor を使っているときは、ウォッチが Tor を通さずに取りに行くので送らない）
 */
export function buildPayload(opts: {
  items: AlertLike[];
  lastSeen: number;
  signedIn: boolean;
  canSign: boolean;
  profile: ProfileLookup;
  silenced?: (item: AlertLike) => boolean;
  snippetOf?: (id: string) => string | undefined;
  pictures?: boolean;
  quick?: string[];
  reactions?: string[];
  now?: number;
}): WatchPayload {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const items: WatchItem[] = [];
  let unread = 0;
  const sorted = opts.signedIn ? [...opts.items].sort((a, b) => b.createdAt - a.createdAt) : [];
  for (const a of sorted) {
    if (!KINDS.has(a.type) || a.actors.length === 0) continue;
    if (opts.silenced?.(a)) continue;
    const kind = a.type as WatchKind;
    const isUnread = a.createdAt > opts.lastSeen;
    if (isUnread) unread++;
    if (items.length >= WATCH_MAX_ITEMS) continue;
    const actor = a.actors[0];
    const p = opts.profile(actor);
    const text = kind === "like" ? (a.reactions?.map((r) => r.label).join(" ") || "+") : a.text;
    const answerable = ANSWERABLE.has(kind) && !!a.openId && HEX64.test(a.openId);
    const snippetId = kind === "like" || kind === "zap" || kind === "repost" ? a.targetId : undefined;
    items.push({
      key: a.key,
      kind,
      at: a.createdAt,
      actor,
      name: clip(p.name, 40) ?? actor.slice(0, 8),
      picture: opts.pictures === false ? undefined : safePicture(p.picture),
      others: a.actors.length > 1 ? a.actors.length - 1 : undefined,
      text: clip(text, WATCH_MAX_TEXT),
      snippet: snippetId ? clip(opts.snippetOf?.(snippetId), WATCH_MAX_SNIPPET) : undefined,
      sats: typeof a.sats === "number" && a.sats > 0 ? Math.floor(a.sats) : undefined,
      replyTo: answerable ? a.openId : undefined,
      unread: isUnread,
    });
  }
  return {
    v: WATCH_VERSION,
    at: now,
    signedIn: opts.signedIn,
    canSign: opts.signedIn && opts.canSign,
    unread,
    items,
    quick: (opts.quick ?? DEFAULT_QUICK_REPLIES).map((q) => clip(q, 60)).filter((q): q is string => !!q).slice(0, 8),
    reactions: (opts.reactions ?? DEFAULT_REACTIONS).filter((r) => [...r].length <= 4).slice(0, 8),
  };
}

/** 中身が同じなら送り直さないための印（時刻は比べない） */
export function payloadKey(p: WatchPayload): string {
  return JSON.stringify({ ...p, at: 0 });
}

/**
 * ウォッチから届いた頼みを確かめる。形が合わないもの・いま送ってある一覧にない投稿への頼みは null。
 * allowed：返信・リアクションしてよい投稿の id（最後に送った一覧の replyTo）
 */
export function parseRequest(raw: unknown, allowed: ReadonlySet<string>): WatchRequest | null {
  let v: unknown = raw;
  if (typeof raw === "string") {
    if (raw.length > 8000) return null;
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  if (r.v !== WATCH_VERSION) return null;
  if (typeof r.id !== "string" || !REQUEST_ID.test(r.id)) return null;
  if (r.action !== "reply" && r.action !== "react") return null;
  if (typeof r.target !== "string" || !HEX64.test(r.target) || !allowed.has(r.target)) return null;
  if (typeof r.text !== "string") return null;
  const text = r.text.trim();
  if (!text) return null;
  const max = r.action === "reply" ? WATCH_MAX_REPLY : WATCH_MAX_REACTION;
  if ([...text].length > max) return null;
  if (r.action === "react" && /\s/.test(text)) return null;
  const at = typeof r.at === "number" && Number.isFinite(r.at) ? Math.floor(r.at) : 0;
  return { v: WATCH_VERSION, id: r.id, action: r.action, target: r.target, text, at };
}

/** 返信・リアクションしてよい投稿の id（送った一覧から） */
export function answerableIds(p: WatchPayload): Set<string> {
  return new Set(p.items.map((i) => i.replyTo).filter((id): id is string => !!id));
}

/** 済ませた頼みの id の並び（新しいものを後ろに足し、古いものから捨てる） */
export function rememberDone(done: string[], id: string): string[] {
  const next = done.filter((d) => d !== id);
  next.push(id);
  return next.length > WATCH_DONE_KEEP ? next.slice(next.length - WATCH_DONE_KEEP) : next;
}

export function resultOf(id: string, status: WatchResultStatus, error?: string): WatchResult {
  return { v: WATCH_VERSION, id, status, ...(error ? { error: clip(error, 120) } : null) };
}
