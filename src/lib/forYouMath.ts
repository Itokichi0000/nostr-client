// ホームの「おすすめ」（あなたへのおすすめ）の点数と並べ方。画面・NDK を持たない（tests/unit/forYouMath.test.ts が Node で直接読む）。
//
// 点数は端末の中だけで付け、どこにも送らない。手がかり：
// - 自分がいいね・リポスト・返信した相手（その人の新しい投稿は上に）
// - よく使うハッシュタグ・フォローしているタグ（kind 10015）・いいねした投稿のタグと言葉
// - 投稿の言葉が画面の言葉と同じか
// - 新しさ（時間で減る）
// - 反応の数（見えた投稿の分だけ。stats.ts）
// - フォローのフォローの人数（フォローしている人のうち何人がその人をフォローしているか）
// 返信・フォロー中の人の投稿は弱める（フォロー中の人はホームの「フォロー」で読める）。同じ人ばかり並ばないよう、1 人の数を抑える。
//
// @/ を使わない・React Native を import しない（10-95 章の決まり）

/** 1 件の候補（hook が NDKEvent から作る） */
export type ForYouCandidate = {
  id: string;
  pubkey: string;
  createdAt: number;
  /** ハッシュタグ（小文字） */
  tags: string[];
  /** 本文の言葉（wordsOf） */
  words: string[];
  /** 推しはかった言葉（langDetect）。わからなければ null */
  lang: string | null;
  /** ほかの人への返信か */
  isReply: boolean;
  /** フォローしている人か */
  followed: boolean;
  /** 反応の数（わかっていれば） */
  engagement?: { likes: number; reposts: number; replies: number; zapSats: number };
};

/** 自分のやりとりの数（その人に） */
export type AuthorAffinity = { likes: number; reposts: number; replies: number };

/** 点数の手がかり（すべて端末の中だけ） */
export type ForYouSignals = {
  authors: ReadonlyMap<string, AuthorAffinity>;
  /** 自分がよく使うハッシュタグ（小文字 → 0〜1。新しく使ったものほど大きい） */
  myTags: ReadonlyMap<string, number>;
  /** フォローしているタグ（小文字） */
  followedTags: ReadonlySet<string>;
  /** いいねした投稿のタグ（小文字 → 数） */
  likedTags: ReadonlyMap<string, number>;
  /** いいねした投稿の言葉（→ 数） */
  likedWords: ReadonlyMap<string, number>;
  /** 画面の言葉（ja・en） */
  uiLang: string;
  /** フォローのフォロー：その人をフォローしている、自分のフォローの人の数 */
  fof: ReadonlyMap<string, number>;
};

export const EMPTY_SIGNALS: ForYouSignals = {
  authors: new Map(),
  myTags: new Map(),
  followedTags: new Set(),
  likedTags: new Map(),
  likedWords: new Map(),
  uiLang: "ja",
  fof: new Map(),
};

/** なぜ出たか（いちばん効いた手がかり）。画面では小さな札にする */
export type ForYouReason =
  | { code: "liked" }
  | { code: "talked" }
  | { code: "tag"; tag: string }
  | { code: "fof"; n: number }
  | { code: "popular" }
  | { code: "word"; word: string };

export type ScoredItem = { id: string; pubkey: string; createdAt: number; score: number; reason: ForYouReason | null };

/** 新しさの半減期（時間） */
export const HALF_LIFE_HOURS = 8;
/** 札を出す、手がかりの効き目の下限 */
export const REASON_MIN = 1;
/** 1 回に並べる中での、1 人の数の上限 */
export const MAX_PER_AUTHOR = 3;
/** 同じ人の 2 件目からの減点（1 件ごと） */
export const AUTHOR_PENALTY = 1.5;
/** フォロー中の人の投稿の減点 */
export const FOLLOWED_PENALTY = 1.5;
/** 返信の減点 */
export const REPLY_PENALTY = 2.5;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** 新しさ（0〜3）。先の時刻のものは「いま」として扱う */
export function recencyScore(createdAt: number, now: number): number {
  const ageH = Math.max(0, now - createdAt) / 3600;
  return 3 * Math.pow(2, -ageH / HALF_LIFE_HOURS);
}

/** その人とのやりとり（0〜4。多いほど大きいが、上限に近づくほど増えにくい） */
export function affinityScore(a: AuthorAffinity | undefined): number {
  if (!a) return 0;
  const raw = a.likes + 1.5 * a.reposts + 1.5 * a.replies;
  return raw <= 0 ? 0 : 4 * (1 - Math.exp(-raw / 3));
}

/** フォローのフォロー（0〜4） */
export function fofScore(n: number | undefined): number {
  if (!n || n <= 0) return 0;
  return Math.min(4, 1.2 * Math.log2(1 + n));
}

/** 反応の数（0〜4） */
export function engagementScore(e: ForYouCandidate["engagement"]): number {
  if (!e) return 0;
  const raw = Math.max(0, e.likes) + 2 * Math.max(0, e.reposts) + 2 * Math.max(0, e.replies) + Math.min(20, Math.max(0, e.zapSats) / 100);
  return raw <= 0 ? 0 : Math.min(4, 0.9 * Math.log2(1 + raw));
}

/** ハッシュタグ（0〜4）と、いちばん効いたタグ */
export function tagScore(tags: readonly string[], s: ForYouSignals): { score: number; best: string | null } {
  let best = 0;
  let bestTag: string | null = null;
  let rest = 0;
  for (const t of tags) {
    let v = 0;
    const mine = s.myTags.get(t);
    if (mine) v = Math.max(v, 3 * clamp(mine, 0, 1));
    if (s.followedTags.has(t)) v = Math.max(v, 2.5);
    const liked = s.likedTags.get(t);
    if (liked) v = Math.max(v, (2 * Math.min(liked, 3)) / 3);
    if (v <= 0) continue;
    if (v > best) {
      rest += best;
      best = v;
      bestTag = t;
    } else rest += v;
  }
  return { score: Math.min(4, best + 0.3 * rest), best: bestTag };
}

/** いいねした投稿の言葉（0〜2）と、いちばん効いた言葉 */
export function wordScore(words: readonly string[], s: ForYouSignals): { score: number; best: string | null } {
  let sum = 0;
  let best = 0;
  let bestWord: string | null = null;
  for (const w of words) {
    const n = s.likedWords.get(w);
    if (!n) continue;
    const v = (0.8 * Math.min(n, 3)) / 3;
    sum += v;
    if (v > best) {
      best = v;
      bestWord = w;
    }
  }
  return { score: Math.min(2, sum), best: bestWord };
}

/** 言葉が画面の言葉と同じか（同じ +1.5・違う -2・わからない 0） */
export function langScore(lang: string | null, uiLang: string): number {
  if (!lang) return 0;
  return lang === uiLang ? 1.5 : -2;
}

/** 1 件の点数と、なぜ出たか */
export function scoreCandidate(c: ForYouCandidate, s: ForYouSignals, now: number): { score: number; reason: ForYouReason | null } {
  const aff = s.authors.get(c.pubkey);
  const affinity = affinityScore(aff);
  const fof = c.followed ? 0 : fofScore(s.fof.get(c.pubkey));
  const tag = tagScore(c.tags, s);
  const word = wordScore(c.words, s);
  const engagement = engagementScore(c.engagement);
  const score =
    recencyScore(c.createdAt, now) +
    affinity +
    fof +
    tag.score +
    word.score +
    engagement +
    langScore(c.lang, s.uiLang) -
    (c.isReply ? REPLY_PENALTY : 0) -
    (c.followed ? FOLLOWED_PENALTY : 0);

  // なぜ出たか：いちばん効いた手がかり（効き目が REASON_MIN より小さければ出さない）
  const options: [number, ForYouReason | null][] = [
    [affinity, aff ? (aff.likes >= aff.reposts + aff.replies ? { code: "liked" } : { code: "talked" }) : null],
    [tag.score, tag.best ? { code: "tag", tag: tag.best } : null],
    [fof, fof > 0 ? { code: "fof", n: s.fof.get(c.pubkey) ?? 0 } : null],
    [engagement >= 2.5 ? engagement : 0, { code: "popular" }],
    [word.score, word.best ? { code: "word", word: word.best } : null],
  ];
  let reason: ForYouReason | null = null;
  let top = REASON_MIN - 1e-9;
  for (const [v, r] of options)
    if (r && v > top) {
      top = v;
      reason = r;
    }
  return { score: Number.isFinite(score) ? score : -Infinity, reason };
}

/**
 * 点数の高い順に並べ、同じ人ばかり並ばないようにする。同じ人の 2 件目からは AUTHOR_PENALTY ずつ下げ、MAX_PER_AUTHOR 件で打ち切る。
 * already：近くにすでに並んでいる人の数（足す分を並べるとき、上・下の並びの人も数える）
 */
export function diversify(items: readonly ScoredItem[], already?: ReadonlyMap<string, number>, maxPerAuthor = MAX_PER_AUTHOR): ScoredItem[] {
  // 人ごとに、点数の高い順の列
  const queues = new Map<string, ScoredItem[]>();
  for (const it of [...items].sort(byScore)) {
    const q = queues.get(it.pubkey);
    if (q) q.push(it);
    else queues.set(it.pubkey, [it]);
  }
  const used = new Map<string, number>(already ?? []);
  const out: ScoredItem[] = [];
  // 毎回、各人の先頭の中から（減点したうえで）いちばん高いものを選ぶ
  for (;;) {
    let pick: ScoredItem | null = null;
    let pickScore = -Infinity;
    for (const [pk, q] of queues) {
      const n = used.get(pk) ?? 0;
      if (q.length === 0 || n >= maxPerAuthor) continue;
      const v = q[0].score - AUTHOR_PENALTY * n;
      if (v > pickScore || (v === pickScore && pick && tieBreak(q[0], pick) < 0)) {
        pick = q[0];
        pickScore = v;
      }
    }
    if (!pick) break;
    queues.get(pick.pubkey)!.shift();
    used.set(pick.pubkey, (used.get(pick.pubkey) ?? 0) + 1);
    out.push(pick);
  }
  return out;
}

const tieBreak = (a: ScoredItem, b: ScoredItem) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byScore = (a: ScoredItem, b: ScoredItem) => b.score - a.score || tieBreak(a, b);

/** 候補に点数を付けて並べる（同じ id は 1 つ） */
export function rankForYou(
  cands: readonly ForYouCandidate[],
  s: ForYouSignals,
  now: number,
  { limit = 200, already }: { limit?: number; already?: ReadonlyMap<string, number> } = {},
): ScoredItem[] {
  const seen = new Set<string>();
  const scored: ScoredItem[] = [];
  for (const c of cands) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    const { score, reason } = scoreCandidate(c, s, now);
    if (score === -Infinity) continue;
    scored.push({ id: c.id, pubkey: c.pubkey, createdAt: c.createdAt, score, reason });
  }
  return diversify(scored, already).slice(0, limit);
}

/**
 * あとから「新しく見つけた」と知らせるための点数の下限：いま並んでいるものの上から 4 割のあたりの点数。
 * 下限より低い新着は知らせない（世界のリレーは新着がずっと流れるので、全部を「新しいのろし」にすると多すぎる）
 */
export function qualifyScore(scores: readonly number[]): number {
  if (scores.length === 0) return -Infinity;
  const sorted = [...scores].sort((a, b) => b - a);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.4))];
}

/**
 * 並べ終えたあとに届いた候補を分ける：いちばん下より古いもの（さかのぼって読んだ分）は下に足す、
 * それより新しいもので下限を超えたものは「新しいのろし」として溜める、ほかは出さない
 */
export function splitArrivals(items: readonly ScoredItem[], oldestShown: number, threshold: number): { older: ScoredItem[]; newer: ScoredItem[] } {
  const older: ScoredItem[] = [];
  const newer: ScoredItem[] = [];
  for (const it of items) {
    if (it.createdAt < oldestShown) older.push(it);
    else if (it.score >= threshold) newer.push(it);
  }
  return { older, newer };
}

// ─── 言葉 ─────────────────────────────

/** 言葉として数えない、短くよく出るもの */
const STOP = new Set([
  "this", "that", "with", "have", "from", "just", "they", "what", "when", "your", "about", "will", "there", "their", "would", "like", "been", "were", "here", "some", "more", "into", "than", "then", "them", "only", "also", "very", "nostr",
  "https", "http", "ます", "です", "こと", "もの", "これ", "それ", "あれ", "ところ", // i18n-ignore
]);

const URLISH = /(?:https?:\/\/|nostr:|wss?:\/\/)[^\s]{1,2000}/g;
/** カタカナ 3〜12 文字・漢字 2〜6 文字・英字 4〜20 文字 */
const WORD = /[ァ-ヴー]{3,12}|[一-龠々]{2,6}|[A-Za-z]{4,20}/g;
/** 読むのは本文の頭だけ */
const WORDS_HEAD = 600;
const MAX_WORDS = 30;

/** 本文の言葉（小文字・重なりなし・30 個まで）。URL・nostr: の参照は除く */
export function wordsOf(content: string): string[] {
  const head = content.slice(0, WORDS_HEAD).replace(URLISH, " ");
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of head.matchAll(WORD)) {
    const w = m[0].toLowerCase();
    if (w.replace(/ー/g, "").length < 2 || STOP.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= MAX_WORDS) break;
  }
  return out;
}

/** ハッシュタグ（t タグ。小文字・40 文字まで・10 個まで） */
export function hashtagsOf(tags: readonly (readonly string[])[]): string[] {
  const out: string[] = [];
  for (const t of tags) {
    if (t[0] !== "t" || typeof t[1] !== "string") continue;
    const v = t[1].trim().toLowerCase();
    if (!v || v.length > 40 || out.includes(v)) continue;
    out.push(v);
    if (out.length >= 10) break;
  }
  return out;
}

/** 自分がよく使うタグの重み：新しく使ったもの（並びの前のほう）ほど大きい（1 → 0.4） */
export function myTagWeights(used: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  used.slice(0, 40).forEach((t, i) => {
    const k = t.toLowerCase();
    if (!out.has(k)) out.set(k, 1 - (0.6 * i) / 40);
  });
  return out;
}

/** 数え上げに足す（上限つき） */
export function bump(map: Map<string, number>, key: string, by = 1, max = 2000): void {
  if (!map.has(key) && map.size >= max) return;
  map.set(key, (map.get(key) ?? 0) + by);
}

/** フォローのフォローの数から、読む人を選ぶ（多い順・limit 人まで。同じ数なら公開鍵の順） */
export function topFof(counts: ReadonlyMap<string, number>, limit: number): string[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, limit)
    .map(([pk]) => pk);
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** 公開鍵の順と少しずらした順（頭の文字だけで選ぶと、似た鍵の人ばかりになるので、途中から読む） */
const mix = (pk: string) => pk.slice(8) + pk.slice(0, 8);

/**
 * フォローのフォローを調べるフォローの人を選ぶ：やりとりの多い人を先に、残りは公開鍵から決まる順（毎回同じ人を選ぶ）で、limit 人まで
 */
export function pickFollowSample(follows: readonly string[], authors: ReadonlyMap<string, AuthorAffinity>, limit: number): string[] {
  const weight = (pk: string) => {
    const a = authors.get(pk);
    return a ? a.likes + 1.5 * a.reposts + 1.5 * a.replies : 0;
  };
  return [...follows]
    .map((pk) => ({ pk, w: weight(pk) }))
    .sort((a, b) => b.w - a.w || cmp(mix(a.pk), mix(b.pk)))
    .slice(0, limit)
    .map((x) => x.pk);
}
