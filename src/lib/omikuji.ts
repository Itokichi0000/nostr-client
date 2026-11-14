// i18n-ignore-file（運勢・言葉の表は日本語のまま持ち、出すところで t() する。辞書 en/lib.ts に訳あり。投稿の文 omikujiPost は t() で作る）
// 1 日 1 回のおみくじ。公開鍵と日本時間の日付から sha256 で決めるので、同じ日なら何度引いても同じ結果。
// 秘密のものは何も使わない（だれでも、その人のその日の結果を同じように出せる。遊びなので困らない）
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

import { DEFAULT_RELAYS } from "@/config/relays";
import { dayKey, japanDay, type JapanDay } from "./japanDate";
import { kv } from "./kv";
import { hostLabel } from "./urlParts";
import { t } from "@/i18n";

export type OmikujiRank = "大吉" | "中吉" | "小吉" | "吉" | "末吉" | "凶";

/** 出やすさ（合わせて 100） */
const RANKS: { rank: OmikujiRank; weight: number; color: string; words: string[] }[] = [
  {
    rank: "大吉",
    weight: 16,
    color: "#d9342b",
    words: [
      "上げたのろしが、遠くの丘まで届く日。思いきって書いてみましょう",
      "まわりの人とのご縁が、ぐっと強くなる日。ひとことの返信が実を結びます",
      "何をしても追い風。気になっていた人に、そっと話しかけてみては",
    ],
  },
  {
    rank: "中吉",
    weight: 20,
    color: "#e0662a",
    words: [
      "ゆっくり進めば、よい知らせが届きます",
      "人のよいところを見つけてリアクションすると、運が広がります",
      "朝のうちに始めたことが、夕方にはかたちになります",
    ],
  },
  {
    rank: "小吉",
    weight: 18,
    color: "#d9941a",
    words: [
      "小さなうれしいことが、いくつも重なる日",
      "いつもと違うリレーをのぞくと、思わぬ出会いがあります",
      "急がず、ていねいに。返信は少し寝かせてから",
    ],
  },
  {
    rank: "吉",
    weight: 22,
    color: "#3f9a5a",
    words: [
      "落ち着いて過ごせる日。好きなものの話をすると楽しくなります",
      "前に書いたことを読み返すと、よいヒントがあります",
      "あたたかいお茶を飲んで、のんびりタイムラインを眺めましょう",
    ],
  },
  {
    rank: "末吉",
    weight: 16,
    color: "#3d7ad6",
    words: [
      "これからだんだんよくなる運。種をまくつもりで投稿を",
      "今日の小さな一歩が、来週の大きな実りになります",
      "あせらず待てば、うれしい返事が来ます",
    ],
  },
  {
    rank: "凶",
    weight: 8,
    color: "#6b5f8f",
    words: [
      "凶はここから上がるだけ。今日はやさしい言葉を多めに",
      "鍵の控えを見直すとよい日。備えあれば憂いなし",
      "無理をせず、早めに休むと明日は晴れます",
    ],
  },
];

/** 運勢の細かいところ（言葉は ランク によらず、やさしいもの） */
const LINES: { label: string; words: string[] }[] = [
  { label: "願いごと", words: ["かないます。Zap とともに", "時間をかければ、かないます", "人に話すと近づきます", "思いがけない形でかないます"] },
  { label: "待ち人", words: ["来ます。フォローを返してくれます", "遅れて来ます。DM を確かめて", "近くにいます。リアクションに気づいて", "来ます。にぎやかに"] },
  { label: "失せ物", words: ["ブックマークの中にあります", "下書きの中から出てきます", "高いところ（上のほう）を探して", "人に聞くと見つかります"] },
  { label: "商い", words: ["小さな Zap がたくさん届きます", "続けることで実ります", "ご縁が利をよびます", "今日は種まき、明日に実り"] },
  { label: "学び", words: ["NIP を 1 つ読むとよし", "人に教えると身につきます", "朝に学ぶとはかどります", "わからないことは素直に聞いて"] },
  { label: "旅立ち", words: ["新しいリレーへ。よい風が吹きます", "近くの集まりに顔を出すとよし", "行き先は、ゆっくり決めて", "どこへ行っても、よい出会い"] },
];

const LUCKY_SATS = [5, 15, 21, 42, 45, 69, 100, 115, 210, 314, 420, 777, 1000, 2100, 8888];
const LUCKY_EMOJI = ["🌸", "🍵", "🍡", "🎏", "🦊", "🐈", "🍙", "🎐", "⛩️", "🍊", "🌙", "🔥"];

export type Omikuji = {
  rank: OmikujiRank;
  color: string;
  /** 第 何 番 */
  number: number;
  words: string;
  lines: { label: string; text: string }[];
  luckySats: number;
  luckyRelay: string;
  luckyEmoji: string;
  /** その日の日付（日本時間） */
  day: string;
};

/** 公開鍵とその日（日本時間）から引く。同じ日なら何度でも同じ結果 */
export function drawOmikuji(pubkey: string, day: JapanDay = japanDay()): Omikuji {
  const key = dayKey(day);
  const h = sha256(utf8ToBytes(`noroshi-omikuji:${pubkey}:${key}`));
  const roll = ((h[0] << 8) | h[1]) % 100;
  let acc = 0;
  const pick = RANKS.find((r) => (acc += r.weight) > roll) ?? RANKS[RANKS.length - 1];
  const relays = DEFAULT_RELAYS.map(hostLabel).filter(Boolean);
  return {
    rank: pick.rank,
    color: pick.color,
    number: (((h[2] << 8) | h[3]) % 100) + 1,
    words: pick.words[h[4] % pick.words.length],
    lines: LINES.map((l, i) => ({ label: l.label, text: l.words[h[5 + i] % l.words.length] })),
    luckySats: LUCKY_SATS[h[12] % LUCKY_SATS.length],
    luckyRelay: relays[h[13] % relays.length] ?? "yabu.me",
    luckyEmoji: LUCKY_EMOJI[h[14] % LUCKY_EMOJI.length],
    day: key,
  };
}

/** 投稿にするときの本文（ハッシュタグ #おみくじ で t タグが付く） */
export function omikujiPost(o: Omikuji): string {
  return [
    t("⛩️ 今日のおみくじは「{rank}」（第{number}番）", { rank: t(o.rank), number: o.number }),
    t("「{words}」", { words: t(o.words) }),
    t("ラッキー sats：{sats}　ラッキーなリレー：{relay}　{emoji}", { sats: o.luckySats, relay: o.luckyRelay, emoji: o.luckyEmoji }),
    t("#おみくじ"),
  ].join("\n");
}

const drawnKey = (pubkey: string) => `noroshi.omikuji.${pubkey}`;

/** 今日もう引いたか（引き直しても同じ結果なので、案内を出すだけ） */
export function drawnToday(pubkey: string, day: JapanDay = japanDay()): boolean {
  try {
    return kv.getItem(drawnKey(pubkey)) === dayKey(day);
  } catch {
    return false;
  }
}

export function markDrawn(pubkey: string, day: JapanDay = japanDay()) {
  try {
    kv.setItem(drawnKey(pubkey), dayKey(day));
  } catch {
    // 覚えられなくても、結果は同じ
  }
}
