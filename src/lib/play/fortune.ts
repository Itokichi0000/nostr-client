// i18n-ignore-file（おみくじの言葉の表。出すところで t() を通す。英語の訳は src/i18n/en/playPost1.ts に手で足す）
// サイコロ投稿・おみくじ投稿：結果を、できあがったイベントの id（中身の SHA-256）から決める。
// 画面の部品を持たない（tests/unit/fortune.test.ts）。形は docs/custom-events.md。
//
// 決め方（ほかのクライアントでも同じ結果を出せるように、ここに書く）：
// - id（64 桁の 16 進数）を、先頭から 4 バイトずつ 8 つの数（符号なし 32 ビット・ビッグエンディアン）に分ける。0 番〜7 番
// - 「n 面を振る」：k 番から順に、floor(2^32 / n) * n より小さいはじめの数 v を取り、(v mod n) + 1（かたよりをなくすため）。
//   7 番まで全部はずれたら（まず起きない）、k 番の数で (v mod n) + 1
// - サイコロ：0 番から。おみくじの運勢：2 番から 100 面を振り、重みの表に当てる。おみくじのひとこと：4 番から、ひとことの数の面を振る
//
// id は署名する前に中身から決まるので、投稿した人が「この目にしたい」と選ぶことはできない（上げる前に結果は見えない）。
// ただし、気に入る結果が出るまで作り直す（時刻を変えて id を変える）ことは、道具を使えばできる。遊びのためのもので、公正な抽選には使わない

import { CUSTOM_TAGS } from "../../nostr/customEvents";

type Tags = readonly (readonly string[])[];

const HEX64 = /^[0-9a-f]{64}$/;
const SPACE32 = 0x1_0000_0000;

/** id の i 番（0〜7）の 4 バイト */
const window32 = (id: string, i: number): number => parseInt(id.slice(i * 8, i * 8 + 8), 16);

/** id から n 面を振る（1〜n）。from：使いはじめる番。id の形がおかしければ null */
export function rollFromId(id: string, sides: number, from = 0): number | null {
  if (typeof id !== "string" || !HEX64.test(id)) return null;
  if (!Number.isInteger(sides) || sides < 2 || sides > 100_000) return null;
  if (!Number.isInteger(from) || from < 0 || from > 7) return null;
  const limit = Math.floor(SPACE32 / sides) * sides;
  for (let i = from; i < 8; i++) {
    const v = window32(id, i);
    if (v < limit) return (v % sides) + 1;
  }
  return (window32(id, from) % sides) + 1;
}

// ── サイコロ

export const DICE_KINDS = ["d6", "d20", "d100"] as const;
export type DiceKind = (typeof DICE_KINDS)[number];

const SIDES: Record<DiceKind, number> = { d6: 6, d20: 20, d100: 100 };

export const isDiceKind = (v: unknown): v is DiceKind => typeof v === "string" && (DICE_KINDS as readonly string[]).includes(v);

export const diceSides = (kind: DiceKind): number => SIDES[kind];

export const diceTag = (kind: DiceKind): string[] => [CUSTOM_TAGS.dice, kind];

/** 投稿に付いているサイコロ（知らない値は捨てる。いくつもあれば、はじめの知っている 1 つ） */
export function diceOf(tags: Tags): DiceKind | null {
  for (const t of tags) if (t[0] === CUSTOM_TAGS.dice && isDiceKind(t[1])) return t[1];
  return null;
}

/** サイコロの目（1〜面の数） */
export function diceRoll(id: string, kind: DiceKind): number | null {
  return rollFromId(id, SIDES[kind], 0);
}

// ── おみくじ

export type OmikujiTone = "good" | "mid" | "bad";
export type OmikujiRank = { id: string; label: string; weight: number; tone: OmikujiTone };

/** 運勢と重み（合わせて 100） */
export const OMIKUJI_RANKS: readonly OmikujiRank[] = [
  { id: "daikichi", label: "大吉", weight: 16, tone: "good" },
  { id: "chukichi", label: "中吉", weight: 20, tone: "good" },
  { id: "shokichi", label: "小吉", weight: 20, tone: "mid" },
  { id: "kichi", label: "吉", weight: 22, tone: "mid" },
  { id: "suekichi", label: "末吉", weight: 12, tone: "mid" },
  { id: "kyo", label: "凶", weight: 8, tone: "bad" },
  { id: "daikyo", label: "大凶", weight: 2, tone: "bad" },
];

/** ひとこと（運勢の調子ごとに 6 つ。数を変えると、前の投稿の結果が変わるので変えない。足すときは別の表にする） */
export const OMIKUJI_WORDS: Record<OmikujiTone, readonly string[]> = {
  good: [
    "思いたったら、すぐ動くとよい",
    "探しものは、すぐ見つかる",
    "待ち人は、向こうからやって来る",
    "のろしは高く上がり、遠くまで届く",
    "新しいことを始めるのに向く日",
    "おいしいものにありつける",
  ],
  mid: [
    "急がず、ゆっくり行くとよい",
    "小さな親切が、あとで返ってくる",
    "待ち人は、少し遅れて来る",
    "探しものは、足もとにある",
    "早く寝ると、運がひらける",
    "ていねいな言葉に、よい返事が来る",
  ],
  bad: [
    "今日は、むりをしない",
    "忘れものと落としものに気をつける",
    "口はわざわいのもと。投稿は読み返してから",
    "甘いものを食べて、ひと休み",
    "待ち人は来ない。こちらから出向くとよい",
    "足もとに気をつけて、ゆっくり歩く",
  ],
};

export const omikujiTag = (): string[] => [CUSTOM_TAGS.omikuji, "1"];

export const hasOmikuji = (tags: Tags): boolean => tags.some((t) => t[0] === CUSTOM_TAGS.omikuji && t[1] === "1");

export type Omikuji = { rank: OmikujiRank; word: string };

/** おみくじの結果（運勢とひとこと。どちらも日本語のまま返す） */
export function omikujiFromId(id: string): Omikuji | null {
  const pick = rollFromId(id, 100, 2);
  if (pick === null) return null;
  let acc = 0;
  let rank = OMIKUJI_RANKS[OMIKUJI_RANKS.length - 1];
  for (const r of OMIKUJI_RANKS) {
    acc += r.weight;
    if (pick <= acc) {
      rank = r;
      break;
    }
  }
  const words = OMIKUJI_WORDS[rank.tone];
  const n = rollFromId(id, words.length, 4);
  if (n === null) return null;
  return { rank, word: words[n - 1] };
}
