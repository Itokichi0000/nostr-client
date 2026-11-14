// DM（とくにグループ）の、LINE・Discord のような機能：投票・アナウンス・送信取消・編集・グループのアイコン・
// グループでの呼び名・退出・メンション。どれも NIP-17 の中身（rumor、kind 14）に Noroshi だけのタグを足して送る。
// 本文はほかのアプリでもそのまま読める文にしておく（ほかのアプリでは、ふつうのメッセージに見える）。
// 他人が書いたタグなので、形・長さを確かめてから使い、送信取消・編集は書いた本人のものにだけ効かせる
import { nip19 } from "@nostr-dev-kit/ndk";

import { isEto, type Eto } from "@/lib/eto";
import { cleanName, npubOf } from "@/lib/format";

import type { DmMessage } from "./types";

export type DmPoll = { question: string; options: string[]; multi: boolean };

export type DmExtras = {
  /** 投票（LINE の投票）。本文は「📊 質問 …」 */
  poll?: DmPoll;
  /** 投票への答え（Noroshi では吹き出しに出さず、投票のカードに数える） */
  vote?: { poll: string; choices: number[] };
  /** このメッセージで、前の自分のメッセージを書き直した（本文が新しい文） */
  edit?: string;
  /** 前の自分のメッセージの送信を取り消した */
  unsend?: string;
  /** アナウンス（全員の会話の上に出す）。空の文字は「外した」 */
  announce?: string;
  /** グループのアイコン（絵文字） */
  icon?: string;
  /** このグループでの呼び名（空の文字は「元に戻した」） */
  nick?: string;
  /** グループを抜けた */
  leave?: true;
  /** 名前を変えた・グループを作った、の知らせ */
  system?: "rename" | "create";
  /** 年賀状（["noroshi-card","nengajo","<干支>","<年>"]）。本文はほかのアプリでも読める文 */
  card?: { kind: "nengajo"; eto: Eto; year?: number };
};

const TAG = {
  poll: "noroshi-poll",
  option: "noroshi-option",
  vote: "noroshi-vote",
  edit: "noroshi-edit",
  unsend: "noroshi-unsend",
  announce: "noroshi-announce",
  icon: "noroshi-icon",
  nick: "noroshi-nick",
  leave: "noroshi-leave",
  system: "noroshi-system",
} as const;

export const MAX_POLL_OPTIONS = 10;
export const MAX_NICK = 32;
const HEX64 = /^[0-9a-f]{64}$/;

const text = (v: unknown, max: number) => (typeof v === "string" ? cleanName(v).trim().slice(0, max) : "");

/** グループのアイコンにできる絵文字か（短く、文字・数字・空白を含まないもの） */
export function isIconEmoji(v: string): boolean {
  return v.length > 0 && v.length <= 16 && [...v].length <= 6 && !/[\sA-Za-z0-9<>"'`]/.test(v);
}

/** rumor のタグから Noroshi の機能を読む（何もなければ undefined） */
export function readExtras(tags: string[][]): DmExtras | undefined {
  const x: DmExtras = {};
  const find = (name: string) => tags.find((t) => t[0] === name);
  const poll = find(TAG.poll);
  if (poll) {
    const question = text(poll[1], 200);
    const options = tags
      .filter((t) => t[0] === TAG.option)
      .map((t) => text(t[1], 80))
      .filter(Boolean)
      .slice(0, MAX_POLL_OPTIONS);
    if (question && options.length >= 2) x.poll = { question, options, multi: poll[2] === "multi" };
  }
  const vote = find(TAG.vote);
  if (vote && HEX64.test(vote[1] ?? "")) {
    const choices = [...new Set((vote[2] ?? "").split(",").map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n < MAX_POLL_OPTIONS);
    x.vote = { poll: vote[1], choices };
  }
  const edit = find(TAG.edit);
  if (edit && HEX64.test(edit[1] ?? "")) x.edit = edit[1];
  const unsend = find(TAG.unsend);
  if (unsend && HEX64.test(unsend[1] ?? "")) x.unsend = unsend[1];
  const ann = find(TAG.announce);
  if (ann && (ann[1] === "" || HEX64.test(ann[1] ?? ""))) x.announce = ann[1];
  const icon = find(TAG.icon);
  if (icon && typeof icon[1] === "string" && isIconEmoji(icon[1])) x.icon = icon[1];
  const nick = find(TAG.nick);
  if (nick) x.nick = text(nick[1], MAX_NICK);
  if (find(TAG.leave)) x.leave = true;
  const sys = find(TAG.system)?.[1];
  if (sys === "rename" || sys === "create") x.system = sys;
  // 年賀状：干支は十二支の 1 字だけ、年は 4 桁だけ受け付ける
  const card = find("noroshi-card");
  if (card && card[1] === "nengajo" && isEto(card[2])) {
    const year = Number(card[3]);
    x.card = { kind: "nengajo", eto: card[2], ...(Number.isInteger(year) && year >= 2000 && year <= 2200 ? { year } : {}) };
  }
  return Object.keys(x).length > 0 ? x : undefined;
}

// ─── 送るときのタグ ───

export const pollTags = (p: DmPoll): string[][] => [[TAG.poll, p.question, p.multi ? "multi" : "single"], ...p.options.map((o) => [TAG.option, o])];
export const voteTags = (poll: string, choices: number[]): string[][] => [[TAG.vote, poll, choices.join(",")]];
export const editTags = (target: string): string[][] => [[TAG.edit, target]];
export const unsendTags = (target: string): string[][] => [[TAG.unsend, target]];
export const announceTags = (target: string | null): string[][] => [[TAG.announce, target ?? ""]];
export const iconTags = (icon: string): string[][] => [[TAG.icon, icon]];
export const nickTags = (nick: string): string[][] => [[TAG.nick, nick]];
export const leaveTags = (): string[][] => [[TAG.leave]];
export const systemTags = (kind: "rename" | "create"): string[][] => [[TAG.system, kind]];
export const nengajoTags = (eto: Eto, year: number): string[][] => [["noroshi-card", "nengajo", eto, String(year)]];

/** 投票の本文（ほかのアプリでも読めるように） */
export function pollText(p: DmPoll): string {
  // i18n-ignore（ほかのアプリでも読める本文）
  return [`📊 ${p.question}`, ...p.options.map((o, i) => `${i + 1}. ${o}`), p.multi ? "（いくつでも選べます）" : ""].filter(Boolean).join("\n");
}

/** 吹き出しにも未読の数にも数えない、裏の知らせ（リアクション・投票の答え・編集） */
export function isQuiet(m: DmMessage): boolean {
  return !!m.react || !!m.x?.vote || !!m.x?.edit;
}

/** 会話の真ん中に小さく出す知らせ（送信取消・アナウンス・アイコン・呼び名・退出・名前の変更） */
export function isSystem(m: DmMessage): boolean {
  const x = m.x;
  return !!x && (!!x.unsend || x.announce !== undefined || !!x.icon || x.nick !== undefined || !!x.leave || !!x.system);
}

// ─── メンション ───

/** みんなへのメンション（LINE の @All）。打つときは「@みんな」 */
export const MENTION_ALL = "@みんな"; // i18n-ignore（送る印。英語の画面では @everyone を入れる。受け取るときはどちらも読む）
const ALL_RE = /(^|\s)@(みんな|all|everyone)(?=\s|$)/i;

/** 自分の npub（吹き出しごとに bech32 に直さないよう、最後のものを覚える） */
let myNpub: { pubkey: string; npub: string } | null = null;
function npubOfMe(me: string): string {
  if (myNpub?.pubkey !== me) myNpub = { pubkey: me, npub: npubOf(me) };
  return myNpub.npub;
}

/** 自分へのメンションがあるか（nostr:npub…・nostr:nprofile…・@みんな） */
export function mentionsMe(content: string, me: string | null | undefined): boolean {
  if (!me || !content) return false;
  if (ALL_RE.test(content)) return true;
  if (!content.includes("nostr:")) return false;
  if (content.includes(`nostr:${npubOfMe(me)}`)) return true;
  if (!content.includes("nostr:nprofile1")) return false;
  for (const match of content.matchAll(/nostr:(nprofile1[02-9ac-hj-np-z]{20,300})/g)) {
    try {
      const d = nip19.decode(match[1]);
      if (d.type === "nprofile" && d.data.pubkey === me) return true;
    } catch {
      // 壊れた nprofile は読まない
    }
  }
  return false;
}

/** 打った「@名前」を、送る文の nostr:npub… に置き換える（長い名前から置き換えて、短い名前が途中に当たらないように） */
export function resolveMentions(body: string, picked: Record<string, string>): string {
  let out = body;
  for (const [label, pubkey] of Object.entries(picked).sort((a, b) => b[0].length - a[0].length)) {
    if (out.includes(label)) out = out.split(label).join(`nostr:${npubOf(pubkey)}`);
  }
  return out;
}

/** 打っているところの「@…」（なければ null）。グループの参加者の候補を出すのに使う */
export function mentionQuery(body: string): string | null {
  const m = body.match(/(?:^|\s)@([^\s@]{0,20})$/);
  return m ? m[1] : null;
}

// ─── 会話の中から組み立てる状態 ───

export type PollTally = { counts: number[]; voters: number; mine: number[]; by: string[][] };

export type ChatState = {
  /** 吹き出しに出さないもの（裏の知らせ・送信を取り消されたもの） */
  hidden: Set<string>;
  /** 書き直した文（元のメッセージの id → 新しい文） */
  edits: Map<string, string>;
  /** 投票の数（投票のメッセージの id → 数） */
  polls: Map<string, PollTally>;
  /** いまのアナウンス */
  announcement: DmMessage | null;
  /** 呼び名（公開鍵 → 呼び名） */
  nicks: Map<string, string>;
  /** グループのアイコン */
  icon?: string;
  /** 抜けた人（そのあと何か送っていれば戻ったとみなす） */
  left: Set<string>;
};

/** 会話のメッセージ（古い順）から、投票の数・アナウンス・送信取消・編集・呼び名をまとめる */
export function chatState(messages: DmMessage[], me: string | null | undefined): ChatState {
  const byId = new Map<string, DmMessage>();
  for (const m of messages) byId.set(m.id, m);
  const hidden = new Set<string>();
  const edits = new Map<string, string>();
  const votes = new Map<string, Map<string, { choices: number[]; at: number }>>();
  const nicks = new Map<string, string>();
  const left = new Set<string>();
  let announce: { id: string | null; at: number } | null = null;
  let icon: string | undefined;
  for (const m of messages) {
    if (m.status === "failed") continue;
    const x = m.x;
    if (!x) {
      if (!m.react) left.delete(m.sender);
      continue;
    }
    // 送信取消・編集は、書いた本人のものにだけ効かせる（他人のメッセージを消させない・書き換えさせない）
    if (x.unsend) {
      const target = byId.get(x.unsend);
      if (target?.sender === m.sender) hidden.add(x.unsend);
      // ほかの人のメッセージを指した取り消しは、知らせの行も出さない（取り消したように見せない）
      else if (target) hidden.add(m.id);
    } else if (x.edit) {
      hidden.add(m.id);
      if (byId.get(x.edit)?.sender === m.sender) edits.set(x.edit, m.content.slice(0, 4000));
    } else if (x.vote) {
      hidden.add(m.id);
      const poll = byId.get(x.vote.poll);
      if (!poll?.x?.poll) continue;
      const choices = x.vote.choices.filter((c) => c < poll.x!.poll!.options.length);
      const list = votes.get(x.vote.poll) ?? new Map();
      const cur = list.get(m.sender);
      if (!cur || cur.at <= m.createdAt) list.set(m.sender, { choices: poll.x.poll.multi ? choices : choices.slice(0, 1), at: m.createdAt });
      votes.set(x.vote.poll, list);
    }
    if (x.announce !== undefined && (!announce || announce.at <= m.createdAt)) announce = { id: x.announce || null, at: m.createdAt };
    if (x.icon) icon = x.icon;
    if (x.nick !== undefined) {
      if (x.nick) nicks.set(m.sender, x.nick);
      else nicks.delete(m.sender);
    }
    if (x.leave) left.add(m.sender);
    else left.delete(m.sender);
  }
  const polls = new Map<string, PollTally>();
  for (const [id, list] of votes) {
    const poll = byId.get(id)!.x!.poll!;
    const counts = poll.options.map(() => 0);
    const by: string[][] = poll.options.map(() => []);
    let voters = 0;
    let mine: number[] = [];
    for (const [who, v] of list) {
      if (v.choices.length > 0) voters += 1;
      for (const c of v.choices) {
        counts[c] += 1;
        by[c].push(who);
      }
      if (who === me) mine = v.choices;
    }
    polls.set(id, { counts, voters, mine, by });
  }
  const target = announce?.id ? byId.get(announce.id) : undefined;
  return {
    hidden,
    edits,
    polls,
    announcement: target && !hidden.has(target.id) ? target : null,
    nicks,
    icon,
    left,
  };
}

const EMPTY_TALLY: PollTally = { counts: [], voters: 0, mine: [], by: [] };
export const tallyOf = (state: ChatState, poll: DmMessage): PollTally => state.polls.get(poll.id) ?? { ...EMPTY_TALLY, counts: poll.x?.poll?.options.map(() => 0) ?? [], by: poll.x?.poll?.options.map(() => []) ?? [] };
