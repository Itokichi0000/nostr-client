// NIP-06：12 語の言葉（シード）から鍵を作る。言葉の生成と鍵の導き出し（BIP-39・BIP-32、m/44'/1237'/0'/0/0）は
// nostr-tools の nip06 に任せ、自分では作らない。12 語そのものは保存しない（画面に出して控えてもらうだけ）
import { nip19 } from "nostr-tools";
import { generateSeedWords, privateKeyFromSeedWords, validateWords } from "nostr-tools/nip06";
import { t } from "@/i18n";

/** 打った言葉をそろえる（大文字・全角の空白・改行・番号「1.」をならす） */
export function normalizeWords(input: string): string {
  return input
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\d{1,2}[.)．:]/g, " ")
    .replace(/[\s、，,・]+/g, " ")
    .trim();
}

/** 12 語・24 語の形として正しいか（言葉の一覧にあり、検査の数字が合う） */
export function wordsLookValid(input: string): boolean {
  const words = normalizeWords(input);
  const n = words.split(" ").length;
  if (n !== 12 && n !== 15 && n !== 18 && n !== 21 && n !== 24) return false;
  try {
    return validateWords(words);
  } catch {
    return false;
  }
}

/** 言葉から nsec を作る（形が正しくなければ投げる） */
export function nsecFromWords(input: string): string {
  const words = normalizeWords(input);
  if (!wordsLookValid(words)) throw new Error(t("言葉が正しくありません（12 語・つづり・順番を確かめてください）"));
  return nip19.nsecEncode(privateKeyFromSeedWords(words));
}

/** 新しい 12 語の言葉 */
export function newSeedWords(): string {
  return generateSeedWords();
}
