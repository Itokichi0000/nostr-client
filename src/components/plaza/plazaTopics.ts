// 広場の話の輪：同じことを話している人を見つけて、ひとつの輪にまとめる（画面の部品を持たない、計算だけのところ）。
// 見るのは、その人の最近の投稿（plazaModel の voicesOf、5 つまで）だけ。
//   やりとり：同じ投稿への返信・引用（スレッドの元が同じ）
//   タグ：同じハッシュタグ
//   あいさつ：おはよう・おやすみ・こんにちは など
//   ことば：2 人以上が書いた、カタカナ・漢字・英字のことば（「ラーメン」「勉強会」「bitcoin」など）
// 新着のたびに輪が組み替わらないよう、前の輪を土台にする（前と同じ話題は少し有利）
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { parseContent } from "@/lib/content";
import type { Voice } from "./plazaModel";

export type TopicKind = "thread" | "tag" | "greeting" | "word";

export type PlazaGroup = {
  /** 話題の印（kind:中身）。輪が続いているかを見るのに使う */
  key: string;
  kind: TopicKind;
  /** 看板に出す名前（#bitcoin・ラーメン・「今日の勉強会…」など） */
  label: string;
  /** 輪に入っている人（並びは公開鍵の順。立つ位置が新着で入れ替わらないように） */
  members: string[];
  /** 人ごとの、この話題の投稿（吹き出しにするもの） */
  posts: Record<string, NDKEvent>;
};

type Candidate = { key: string; kind: TopicKind; label: string; posts: Map<string, NDKEvent> };

/** 話題の強さ（同じ人数なら、やりとり ＞ タグ ＞ あいさつ ＞ ことば） */
const WEIGHT: Record<TopicKind, number> = { thread: 3, tag: 2.2, greeting: 1.6, word: 1.2 };
/** 前と同じ話題に足す点（少しのことで組み替わらないように） */
const KEEP_BONUS = 1.5;

/** ことばとして数えない、よく使うことば */
// i18n-ignore（投稿の中身を見分けるための日本語のことば）
const STOP_WORDS = new Set([
  // 漢字
  "今日", "明日", "昨日", "今年", "去年", "来年", "毎日", "今夜", "今朝", "今回", "最近", "自分", "本当", "時間", "感じ", "普通", // i18n-ignore
  "大丈夫", "一番", "皆様", "皆さん", "全部", "必要", "可能", "場合", "問題", "仕事", "一緒", "気分", "人間", "世界", "相手", // i18n-ignore
  "午前", "午後", "以上", "以下", "部分", "何回", "何度", "結構", "意味", "参加", "投稿", "返信", "画像", "動画", // i18n-ignore
  // カタカナ
  "ノストラ", "ノスター", "コメント", "ポスト", "リプライ", "ユーザー", "アカウント", "クライアント", "リレー", // i18n-ignore
  // 英字
  "nostr", "note", "notes", "npub", "nevent", "naddr", "nprofile", "https", "http", "this", "that", "with", "have", "just", "from",
  "what", "your", "will", "they", "about", "like", "good", "here", "there", "when", "been", "more", "some", "than", "them", "then",
  "were", "into", "only", "also", "very", "much", "really", "today", "people", "think", "know", "want", "going", "time", "make",
  "need", "love", "thanks", "thank", "yeah", "still", "great", "nice", "back", "over", "even", "right", "would", "could", "should",
  "these", "those", "their", "which", "where", "while", "after", "before", "because", "doing", "being", "every", "other",
]);

/** 本文の、ふつうの文のところだけ（URL・nostr: の参照・ハッシュタグ・メンションを除く） */
function plainText(e: NDKEvent): string {
  return parseContent(e.content ?? "", e.tags)
    .map((s) => (s.type === "text" ? s.text : " "))
    .join("");
}

/** ハッシュタグ（t タグと、本文の #…。t タグを付けないクライアントもある） */
function hashtagsOf(e: NDKEvent): string[] {
  const out = e.tags.filter((t) => t[0] === "t" && t[1]).map((t) => t[1]);
  for (const s of parseContent(e.content ?? "", e.tags)) if (s.type === "hashtag") out.push(s.tag);
  return out;
}

/** 話題を探すときに読む長さ・1 つの投稿から取ることばの数（他人が書いた長い投稿で、広場が固まらないように） */
const WORD_SCAN_CHARS = 2000;
const MAX_WORDS = 50;

/**
 * 書かれていることば（同じ投稿の中の重なりは 1 つ）。ことば → 元の書き方（英字は小文字にそろえて数えるので、看板に出す書き方）。
 * 前は、ことばごとに本文を正規表現で探し直して元の書き方を取っていて、長い投稿（64KB）1 つで数百ミリ秒止まっていた（2026-11-03 の点検）
 */
export function wordsOf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const head = text.length > WORD_SCAN_CHARS ? text.slice(0, WORD_SCAN_CHARS) : text;
  const put = (key: string, spelled: string) => {
    if (out.size >= MAX_WORDS || out.has(key) || STOP_WORDS.has(key) || /^ー+$/.test(key)) return;
    out.set(key, spelled);
  };
  // カタカナ 3 文字から（ー を含む）・漢字 2〜6 文字・英字 4 文字から
  for (const m of head.matchAll(/[ァ-ヺー]{3,}/g)) put(m[0], m[0]);
  for (const m of head.matchAll(/[一-鿿々]{2,}/g)) if (m[0].length <= 6) put(m[0], m[0]);
  for (const m of head.matchAll(/[A-Za-z][A-Za-z0-9]{3,}/g)) put(m[0].toLowerCase(), m[0]);
  return out;
}

/** あいさつの種類（なければ null）。名前は出すところで t() を通す */
export function greetingOf(text: string): { key: string; label: string } | null {
  const t = text.toLowerCase();
  if (/おは(よう|よー|よ〜|よ$|ござ)|^\s*gm\b|good morning/.test(t)) return { key: "morning", label: "おはよう ☀️" }; // i18n-ignore
  if (/おやすみ|^\s*gn\b|good night/.test(t)) return { key: "night", label: "おやすみ 🌙" }; // i18n-ignore
  if (/こんにちは|こんばんは|はじめまして|^\s*hello\b|^\s*hi\b/.test(t)) return { key: "hello", label: "あいさつ 👋" }; // i18n-ignore
  if (/おつかれ|お疲れ|乙です/.test(t)) return { key: "otsukare", label: "おつかれさま 🍵" }; // i18n-ignore
  return null;
}

/** スレッドの元（返信なら元の投稿、引用なら引用した投稿、どちらでもなければ自分） */
function threadRoots(e: NDKEvent): string[] {
  const e1 = e.tags.filter((t) => t[0] === "e" && t[1] && t[3] !== "mention");
  const out: string[] = [];
  if (e.kind === 1111) {
    // NIP-22 のコメント：親（e）が投稿のときだけ（コミュニティそのものへの投稿は、同じ輪にしない）
    const parent = e.tags.find((t) => t[0] === "e" && t[1])?.[1];
    out.push(parent ?? e.id);
  } else {
    const root = e1.find((t) => t[3] === "root")?.[1] ?? e1[0]?.[1];
    out.push(root ?? e.id);
  }
  for (const q of e.tags) if (q[0] === "q" && q[1] && /^[0-9a-f]{64}$/.test(q[1])) out.push(q[1]);
  return out;
}

/** 看板に出す、投稿の短い頭（「今日の勉強会…」） */
function snippet(e: NDKEvent, max = 9): string {
  const text = plainText(e).replace(/\s+/g, " ").trim();
  const chars = [...text];
  if (chars.length === 0) return "";
  return `「${chars.length > max ? `${chars.slice(0, max).join("")}…` : text}」`;
}

/** 広場に住んでいる人の、話題の候補（2 人以上が話しているものだけ） */
export function topicCandidates(voices: Map<string, Voice>, residents: string[]): Candidate[] {
  const byKey = new Map<string, Candidate>();
  const add = (key: string, kind: TopicKind, label: string, pubkey: string, post: NDKEvent) => {
    const c = byKey.get(key) ?? { key, kind, label, posts: new Map<string, NDKEvent>() };
    // その人の、いちばん新しい投稿を、この話題の吹き出しにする（voices の posts は新しい順）
    if (!c.posts.has(pubkey)) c.posts.set(pubkey, post);
    byKey.set(key, c);
  };
  const postsById = new Map<string, NDKEvent>();
  for (const pk of residents) for (const e of voices.get(pk)?.posts ?? []) postsById.set(e.id, e);
  // ことばの、元の書き方（英字は小文字にそろえて数えるので、看板にはいちばん多い書き方を出す）
  const spelled = new Map<string, string>();

  for (const pk of residents) {
    for (const e of voices.get(pk)?.posts ?? []) {
      for (const root of threadRoots(e)) add(`thread:${root}`, "thread", "", pk, e);
      for (const raw of hashtagsOf(e)) {
        const tag = raw.toLowerCase();
        if (!spelled.has(`tag:${tag}`)) spelled.set(`tag:${tag}`, `#${raw}`);
        add(`tag:${tag}`, "tag", "", pk, e);
      }
      const text = plainText(e);
      const greet = greetingOf(text);
      if (greet) add(`greeting:${greet.key}`, "greeting", greet.label, pk, e);
      for (const [w, written] of wordsOf(text)) {
        if (!spelled.has(`word:${w}`)) spelled.set(`word:${w}`, written);
        add(`word:${w}`, "word", "", pk, e);
      }
    }
  }

  const out: Candidate[] = [];
  for (const c of byKey.values()) {
    if (c.posts.size < 2) continue;
    if (c.kind === "thread") {
      // 元の投稿が手元にあればその頭、なければ輪の中でいちばん古い投稿の頭
      const root = postsById.get(c.key.slice("thread:".length));
      const first = root ?? [...c.posts.values()].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0))[0];
      c.label = snippet(first) || "やりとり"; // i18n-ignore（出すところで t() を通す）
    } else if (c.kind === "tag" || c.kind === "word") {
      c.label = spelled.get(c.key) ?? c.key.slice(c.key.indexOf(":") + 1);
    }
    out.push(c);
  }
  return out;
}

/**
 * 話題の候補から、話の輪を選ぶ。強い話題から順に、まだ輪に入っていない人を集める（1 人は 1 つの輪だけ）。
 * 2 人に満たない輪は作らない。前と同じ話題は少し有利（KEEP_BONUS）
 */
export function groupTopics(candidates: Candidate[], prev: PlazaGroup[], maxGroups: number, maxSize: number): PlazaGroup[] {
  const before = new Set(prev.map((g) => g.key));
  const prevOf = new Map<string, string>();
  for (const g of prev) for (const m of g.members) prevOf.set(m, g.key);
  const score = (c: Candidate) => c.posts.size * WEIGHT[c.kind] + (before.has(c.key) ? KEEP_BONUS : 0);
  const order = [...candidates].sort((a, b) => score(b) - score(a) || a.key.localeCompare(b.key));
  const taken = new Set<string>();
  const out: PlazaGroup[] = [];
  for (const c of order) {
    if (out.length >= maxGroups) break;
    // 前にこの輪にいた人を先に（輪が少しずつしか変わらないように）、あとは新しく話した人から
    const free = [...c.posts.entries()]
      .filter(([pk]) => !taken.has(pk))
      .sort(([pa, a], [pb, b]) => Number(prevOf.get(pb) === c.key) - Number(prevOf.get(pa) === c.key) || (b.created_at ?? 0) - (a.created_at ?? 0))
      .slice(0, maxSize);
    if (free.length < 2) continue;
    for (const [pk] of free) taken.add(pk);
    out.push({
      key: c.key,
      kind: c.kind,
      label: c.label,
      members: free.map(([pk]) => pk).sort(),
      posts: Object.fromEntries(free),
    });
  }
  return out;
}

/** 輪の顔ぶれが同じか（話題・人） */
export function sameGroups(a: PlazaGroup[], b: PlazaGroup[]): boolean {
  if (a.length !== b.length) return false;
  const byKey = new Map(b.map((g) => [g.key, g]));
  return a.every((g) => {
    const o = byKey.get(g.key);
    return !!o && o.members.length === g.members.length && o.members.every((m, i) => m === g.members[i]);
  });
}

/** 前の輪に人が加わるだけか（輪がなくならず、だれも別の輪へ移らない）。それなら待たずに入れてよい */
export function onlyGrows(next: PlazaGroup[], prev: PlazaGroup[]): boolean {
  const byKey = new Map(next.map((g) => [g.key, g]));
  return prev.every((g) => {
    const n = byKey.get(g.key);
    return !!n && g.members.every((m) => n.members.includes(m));
  });
}

/** 広場からいなくなった人を輪から外す（2 人に満たなくなった輪はなくす） */
export function pruneGroups(groups: PlazaGroup[], residents: string[]): PlazaGroup[] {
  const here = new Set(residents);
  return groups
    .map((g) => (g.members.every((m) => here.has(m)) ? g : { ...g, members: g.members.filter((m) => here.has(m)) }))
    .filter((g) => g.members.length >= 2);
}

/** 輪ごとの色（看板・足もとの敷物・名札の縁・吹き出しの縁）。テーマにかかわらず同じ */
export const GROUP_COLORS = ["#ff7a2f", "#3d8bfd", "#1fa971", "#a259ff", "#ff4f8b", "#d99a00"];

/** 輪の場所を決める。前と同じ話題は同じ場所に、新しい輪は大きいものから、まんなかに近いあいている場所へ */
export function assignSpots(groups: PlazaGroup[], prev: Map<string, number>, spots: number): Map<string, number> {
  const out = new Map<string, number>();
  const used = new Set<number>();
  for (const g of groups) {
    const s = prev.get(g.key);
    if (s !== undefined && s < spots && !used.has(s)) {
      out.set(g.key, s);
      used.add(s);
    }
  }
  const rest = groups.filter((g) => !out.has(g.key)).sort((a, b) => b.members.length - a.members.length);
  for (const g of rest) {
    for (let s = 0; s < spots; s++) {
      if (used.has(s)) continue;
      out.set(g.key, s);
      used.add(s);
      break;
    }
  }
  return out;
}
