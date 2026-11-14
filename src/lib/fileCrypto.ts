// DM の写真・動画の暗号化（NIP-17 の kind 15、encryption-algorithm "aes-gcm"）。
// 鍵とナンスは 16 進数でタグに書く（Amethyst と同じ形：鍵 32 バイト・ナンス 16 バイト。中身は暗号文のうしろに認証タグ 16 バイト）。
// 暗号処理は自前で書かない：ブラウザでは WebCrypto、iPhone では @noble/ciphers（純粋な JavaScript、MIT）を使う
import { gcm } from "@noble/ciphers/aes.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/ciphers/utils.js";
import { t } from "@/i18n";

export type EncryptedFile = { data: Uint8Array; key: string; nonce: string };

const KEY_BYTES = 32;
const NONCE_BYTES = 16;

/** 鍵（AES-128/192/256）とナンス（8〜32 バイト）の形を確かめて読む。形がおかしければ null */
export function readKeyNonce(keyHex: string, nonceHex: string): { key: Uint8Array; nonce: Uint8Array } | null {
  if (!/^[0-9a-f]+$/i.test(keyHex) || !/^[0-9a-f]+$/i.test(nonceHex)) return null;
  if (![32, 48, 64].includes(keyHex.length) || nonceHex.length < 16 || nonceHex.length > 64 || nonceHex.length % 2 !== 0) return null;
  return { key: hexToBytes(keyHex.toLowerCase()), nonce: hexToBytes(nonceHex.toLowerCase()) };
}

/** WebCrypto があればそちら（速く、画面を止めない）。https か localhost のページでだけ使える */
function subtle(): SubtleCrypto | null {
  const s = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  return s && typeof s.encrypt === "function" ? s : null;
}

const asBuffer = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** ファイルを、毎回新しく作った鍵で暗号化する */
export async function encryptFile(plain: Uint8Array): Promise<EncryptedFile> {
  const key = randomBytes(KEY_BYTES);
  const nonce = randomBytes(NONCE_BYTES);
  const s = subtle();
  let data: Uint8Array;
  if (s) {
    const k = await s.importKey("raw", asBuffer(key), "AES-GCM", false, ["encrypt"]);
    data = new Uint8Array(await s.encrypt({ name: "AES-GCM", iv: asBuffer(nonce) }, k, asBuffer(plain)));
  } else {
    data = gcm(key, nonce).encrypt(plain);
  }
  return { data, key: bytesToHex(key), nonce: bytesToHex(nonce) };
}

/** 復号する。鍵がちがう・中身が書きかえられていると失敗する（AES-GCM の認証タグで確かめる） */
export async function decryptFile(data: Uint8Array, keyHex: string, nonceHex: string): Promise<Uint8Array> {
  const parsed = readKeyNonce(keyHex, nonceHex);
  if (!parsed) throw new Error(t("鍵の形が正しくありません"));
  const s = subtle();
  try {
    if (s) {
      const k = await s.importKey("raw", asBuffer(parsed.key), "AES-GCM", false, ["decrypt"]);
      return new Uint8Array(await s.decrypt({ name: "AES-GCM", iv: asBuffer(parsed.nonce) }, k, asBuffer(data)));
    }
    return gcm(parsed.key, parsed.nonce).decrypt(data);
  } catch {
    throw new Error(t("復号できませんでした（ファイルが壊れているか、鍵がちがいます）"));
  }
}
