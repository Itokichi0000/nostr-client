// 返信ミニゲーム：じゃんけん（遊び機能 janken）の決まった計算。画面・保存の部品・@/ の値を import しない（tests/unit/live8.test.ts）。
//
// 流れ（docs/custom-events.md）：
// 1. 出す人は、手そのものは出さず、手と乱数（salt）のハッシュ（コミット）を投稿のタグに付ける
// 2. 相手は返信で手を出す（noroshi-janken-move）
// 3. 出した人が返信で、手と乱数を明かす（noroshi-janken-reveal）。ハッシュが合えば、あとから手を変えていない
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";

import { CUSTOM_TAGS } from "../../nostr/customEvents";

export const HANDS = ["rock", "scissors", "paper"] as const;
export type Hand = (typeof HANDS)[number];

export const HAND_EMOJI: Record<Hand, string> = { rock: "✊", scissors: "✌️", paper: "✋" };
/** 手の名前（日本語のまま。出すところで t() を通す） */
export const HAND_LABEL: Record<Hand, string> = { rock: "グー", scissors: "チョキ", paper: "パー" }; // i18n-ignore

export const JANKEN_VERSION = "v1";
const HEX64 = /^[0-9a-f]{64}$/;
const SALT_RE = /^[0-9a-f]{32,64}$/;

export const isHand = (v: unknown): v is Hand => typeof v === "string" && (HANDS as readonly string[]).includes(v);

/** 乱数（16 バイトの 16 進数） */
export const newSalt = (): string => bytesToHex(randomBytes(16));

/** コミット：sha256("noroshi-janken:v1:<手>:<乱数>") の 16 進数 */
export function jankenCommit(hand: Hand, salt: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(`noroshi-janken:${JANKEN_VERSION}:${hand}:${salt}`)));
}

export type JankenTagNames = { commit: string; move: string; reveal: string };

/** じゃんけんのタグの名前（nostr/customEvents.ts） */
export const JANKEN_NAMES: JankenTagNames = { commit: CUSTOM_TAGS.janken, move: CUSTOM_TAGS.jankenMove, reveal: CUSTOM_TAGS.jankenReveal };

export const commitTag = (names: JankenTagNames, commit: string): string[] => [names.commit, JANKEN_VERSION, commit];
export const moveTag = (names: JankenTagNames, hand: Hand): string[] => [names.move, hand];
export const revealTag = (names: JankenTagNames, hand: Hand, salt: string): string[] => [names.reveal, hand, salt];

/** じゃんけんの投稿のコミット（なければ null） */
export function readCommit(tags: string[][], names: JankenTagNames): string | null {
  const t = tags.find((x) => x[0] === names.commit);
  return t && t[1] === JANKEN_VERSION && HEX64.test(t[2] ?? "") ? t[2] : null;
}

/** 返信で出した手（なければ null） */
export function readMove(tags: string[][], names: JankenTagNames): Hand | null {
  const v = tags.find((x) => x[0] === names.move)?.[1];
  return isHand(v) ? v : null;
}

/** 明かした手と乱数（なければ null） */
export function readReveal(tags: string[][], names: JankenTagNames): { hand: Hand; salt: string } | null {
  const t = tags.find((x) => x[0] === names.reveal);
  if (!t || !isHand(t[1]) || !SALT_RE.test(t[2] ?? "")) return null;
  return { hand: t[1], salt: t[2] };
}

/** 明かした手と乱数が、はじめのコミットに合うか */
export const revealMatches = (commit: string, r: { hand: Hand; salt: string }): boolean => jankenCommit(r.hand, r.salt) === commit;

/** a から見た勝ち負け（1 勝ち・0 あいこ・-1 負け） */
export function judge(a: Hand, b: Hand): 1 | 0 | -1 {
  if (a === b) return 0;
  return (a === "rock" && b === "scissors") || (a === "scissors" && b === "paper") || (a === "paper" && b === "rock") ? 1 : -1;
}

export type JankenMove = { pubkey: string; hand: Hand; at: number };
export type JankenOutcome = { pubkey: string; hand: Hand; /** 出した人（投稿の書き手）から見た勝ち負け */ result: 1 | 0 | -1 };

/**
 * 勝ち負け。出した人の手（明かしてハッシュが合ったもの）と、相手の手（1 人につきいちばん早いもの、出した人のものは除く）。
 * 明かしたあとに出した手は数えない（明かした手を見てから出せるため）。明かしていない・ハッシュが合わないときは null
 */
export function jankenResults(
  commit: string,
  author: string,
  reveal: { hand: Hand; salt: string; at: number } | null,
  moves: JankenMove[],
): { hand: Hand; outcomes: JankenOutcome[] } | null {
  if (!reveal || !revealMatches(commit, reveal)) return null;
  const first = new Map<string, JankenMove>();
  for (const m of [...moves].sort((a, b) => a.at - b.at)) {
    if (m.pubkey === author || first.has(m.pubkey) || m.at > reveal.at) continue;
    first.set(m.pubkey, m);
  }
  return { hand: reveal.hand, outcomes: [...first.values()].map((m) => ({ pubkey: m.pubkey, hand: m.hand, result: judge(reveal.hand, m.hand) })) };
}
