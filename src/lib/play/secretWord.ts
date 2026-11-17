// 合言葉投稿（遊び機能 secretWord）：本文を、合言葉から作った鍵で包む・開ける。形は docs/custom-events.md。
//
// 暗号は自分で書かない。鍵は @noble/hashes の scrypt、封は @noble/ciphers の XChaCha20-Poly1305
// （nostr-tools の NIP-49＝ncryptsec と同じ部品）。ここは、その 2 つをつないで、文字列にする・戻すだけ。
//
// 守れるもの・守れないもの：
// - 包んだ文はだれでも取ってこられるので、短い合言葉は手元で総当たりされる。遊び・仲間うちの合図のためのもの（本当の秘密には DM）
// - 長さは隠さない（暗号文の長さから、本文のおおよその長さがわかる）
//
// このファイルは画面の部品を import しない（ユニットテストからそのまま読む。tests/unit/secretWord.test.ts）
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";

/** 本文の中の印。このあとに base64url（= なし）の「塩 16 | nonce 24 | 暗号文（＋認証タグ 16）」が続く */
export const SECRET_PREFIX = "noroshi-secret:v1:";
/** タグの 2 つ目の値（形の版） */
export const SECRET_VERSION = "v1";

const SALT_BYTES = 16;
const NONCE_BYTES = 24;
const TAG_BYTES = 16;
/** scrypt の重さ（v1 では決め打ち。変えるときは版を上げる）。N = 2^15・r = 8・p = 1 で、メモリは 32MB ほど */
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, dkLen: 32 } as const;

/** 包める本文の長さ（UTF-8 のバイト数） */
export const SECRET_MAX_BYTES = 8192;
/** 合言葉の長さ（文字数。NFKC にして前後の空白を落としたあと） */
export const SECRET_WORD_MIN = 4;
export const SECRET_WORD_MAX = 200;
/** ヒントの長さ（文字数） */
export const SECRET_HINT_MAX = 80;

const MAX_PAYLOAD_BYTES = SALT_BYTES + NONCE_BYTES + SECRET_MAX_BYTES + TAG_BYTES;
/** base64url にした文字数の上限（これより長いものは読まない） */
export const SECRET_MAX_PAYLOAD_CHARS = Math.ceil((MAX_PAYLOAD_BYTES * 4) / 3);

/** 版と形を、封の「一緒に確かめるもの」（AAD）に入れる（別の版・別の使いみちの暗号文を開かない） */
const AAD = utf8ToBytes(SECRET_PREFIX);

/** 合言葉をそろえる：全角・半角のちがい（NFKC）と前後の空白で、開かなくならないように */
export function normalizeWord(word: string): string {
  return word.normalize("NFKC").trim();
}

/** 合言葉として使えるか（長さ） */
export function wordProblem(word: string): "short" | "long" | null {
  const n = [...normalizeWord(word)].length;
  if (n < SECRET_WORD_MIN) return "short";
  if (n > SECRET_WORD_MAX) return "long";
  return null;
}

/** 本文が包める長さか */
export function fitsSecret(text: string): boolean {
  return utf8ToBytes(text).length <= SECRET_MAX_BYTES;
}

const keyOf = (word: string, salt: Uint8Array) => scryptAsync(utf8ToBytes(normalizeWord(word)), salt, SCRYPT);

/**
 * 本文を合言葉で包む。返すのは base64url の文字列（SECRET_PREFIX のあとに続ける分）。
 * 合言葉が短すぎる・長すぎる、本文が空・長すぎるときは投げる（呼ぶ前に wordProblem・fitsSecret で確かめる）。
 * random：乱数（ユニットテストで差し替える。ふだんは OS の乱数）
 */
export async function sealSecret(text: string, word: string, random: (n: number) => Uint8Array = randomBytes): Promise<string> {
  if (wordProblem(word)) throw new Error("secret word length");
  const plain = utf8ToBytes(text);
  if (plain.length === 0 || plain.length > SECRET_MAX_BYTES) throw new Error("secret text length");
  const salt = random(SALT_BYTES);
  const nonce = random(NONCE_BYTES);
  if (salt.length !== SALT_BYTES || nonce.length !== NONCE_BYTES) throw new Error("secret random");
  const key = await keyOf(word, salt);
  const sealed = xchacha20poly1305(key, nonce, AAD).encrypt(plain);
  key.fill(0);
  const out = new Uint8Array(SALT_BYTES + NONCE_BYTES + sealed.length);
  out.set(salt, 0);
  out.set(nonce, SALT_BYTES);
  out.set(sealed, SALT_BYTES + NONCE_BYTES);
  return base64urlnopad.encode(out);
}

const isPayloadChar = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 95;

/**
 * 本文から、包んだ文（SECRET_PREFIX のあとの base64url）を取り出す。なければ・短すぎれば・長すぎれば null。
 * 他人が書いた文なので、正規表現を使わずに前から数える
 */
export function findSecretPayload(content: string): string | null {
  if (typeof content !== "string") return null;
  const at = content.indexOf(SECRET_PREFIX);
  if (at < 0) return null;
  const start = at + SECRET_PREFIX.length;
  let end = start;
  while (end < content.length && end - start <= SECRET_MAX_PAYLOAD_CHARS && isPayloadChar(content.charCodeAt(end))) end++;
  const n = end - start;
  // 塩と nonce と認証タグと、本文 1 バイトより短いものは、包んだ文ではない
  if (n > SECRET_MAX_PAYLOAD_CHARS || n < Math.ceil(((SALT_BYTES + NONCE_BYTES + TAG_BYTES + 1) * 4) / 3)) return null;
  return content.slice(start, end);
}

/**
 * 包んだ文を合言葉で開ける。合言葉が違う・壊れている・長すぎるときは null（投げない）
 */
export async function openSecret(payload: string, word: string): Promise<string | null> {
  try {
    if (typeof payload !== "string" || payload.length > SECRET_MAX_PAYLOAD_CHARS) return null;
    const w = normalizeWord(word);
    if (!w || [...w].length > SECRET_WORD_MAX) return null;
    const bytes = base64urlnopad.decode(payload);
    if (bytes.length <= SALT_BYTES + NONCE_BYTES + TAG_BYTES || bytes.length > MAX_PAYLOAD_BYTES) return null;
    const key = await keyOf(w, bytes.subarray(0, SALT_BYTES));
    try {
      const plain = xchacha20poly1305(key, bytes.subarray(SALT_BYTES, SALT_BYTES + NONCE_BYTES), AAD).decrypt(bytes.subarray(SALT_BYTES + NONCE_BYTES));
      // 認証タグが合ったものだけがここに来る（包んだ人が入れた文そのもの）。壊れた UTF-8 は「？」の字に置き換わる
      return new TextDecoder().decode(plain);
    } finally {
      key.fill(0);
    }
  } catch {
    return null;
  }
}

/** ヒントをタグに入れる形にする（前後の空白を落として、長さを切る。空なら null） */
export function cleanHint(hint: string): string | null {
  const h = [...hint.trim()].slice(0, SECRET_HINT_MAX).join("");
  return h || null;
}

/** 送る本文とタグを組み立てる。notice：知らないクライアントで読める案内の文（1 行） */
export function secretDraft(notice: string, payload: string, hint: string, tags: { secret: string; hint: string }): { text: string; tags: string[][] } {
  const out: string[][] = [[tags.secret, SECRET_VERSION]];
  const h = cleanHint(hint);
  if (h) out.push([tags.hint, h]);
  return { text: `${notice}\n${SECRET_PREFIX}${payload}`, tags: out };
}

/** 投稿に、合言葉投稿の印（版が合うもの）が付いているか */
export function hasSecretTag(tags: string[][], name: string): boolean {
  for (const t of tags) if (t[0] === name && t[1] === SECRET_VERSION) return true;
  return false;
}

/** 投稿のヒント（他人が書いたものなので、長さを切る。なければ空） */
export function hintOf(tags: string[][], name: string): string {
  for (const t of tags) if (t[0] === name && typeof t[1] === "string") return [...t[1]].slice(0, SECRET_HINT_MAX).join("");
  return "";
}
