// Mac 版：秘密鍵を使う処理（署名・暗号化・復号）を、アプリ本体（main プロセス）の中だけで行う。
// 画面（Web 版）には鍵そのものを渡さず、結果（署名・暗号文・平文）だけを返す。
// 画面からの頼みは、形と大きさを確かめてから使う（壊れた頼み・大きすぎる頼みで本体を止めない）。
// 暗号の処理は自前で書かず、Web 版と同じ nostr-tools に任せる（NDK の NDKPrivateKeySigner と同じ呼び方）
const { finalizeEvent, getPublicKey } = require("nostr-tools/pure");
const nip04 = require("nostr-tools/nip04");
const nip44 = require("nostr-tools/nip44");
const nip19 = require("nostr-tools/nip19");

const HEX64 = /^[0-9a-f]{64}$/;
const NSEC = /^nsec1[02-9ac-hj-np-z]{58}$/;

/** 投稿の本文の上限（長文の記事も入る大きさ。リレーが受け付ける大きさよりずっと大きい） */
const MAX_CONTENT = 2 * 1024 * 1024;
/** タグの数の上限（フォローの一覧は数千になる） */
const MAX_TAGS = 50_000;
/** 1 つのタグの中の文字列の数・1 つの文字列の長さの上限 */
const MAX_TAG_ITEMS = 64;
const MAX_TAG_ITEM = 64 * 1024;
/** 全部のタグを合わせた長さの上限 */
const MAX_TAGS_TOTAL = 8 * 1024 * 1024;
/** 暗号化する文・復号する暗号文の上限 */
const MAX_PLAINTEXT = 2 * 1024 * 1024;
const MAX_CIPHERTEXT = 4 * 1024 * 1024;

/** nsec を秘密鍵（32 バイト）にする。形が違えば投げる */
function parseNsec(nsec) {
  if (typeof nsec !== "string" || !NSEC.test(nsec)) throw new Error("nsec の形が正しくありません");
  const decoded = nip19.decode(nsec);
  if (decoded.type !== "nsec" || !(decoded.data instanceof Uint8Array) || decoded.data.length !== 32) {
    throw new Error("nsec の形が正しくありません");
  }
  return decoded.data;
}

function pubkeyOf(sk) {
  return getPublicKey(sk);
}

function checkPubkey(pubkey, what = "公開鍵") {
  if (typeof pubkey !== "string" || !HEX64.test(pubkey)) throw new Error(`${what}の形が正しくありません`);
  return pubkey;
}

/**
 * 署名を頼まれたイベントを確かめ、署名に使う部分（kind・created_at・tags・content）だけを取り出す。
 * pubkey が付いていれば、署名する鍵の公開鍵と同じでなければ断る（ほかの人のイベントとして署名しない）
 */
function checkEvent(event, pubkey) {
  if (!event || typeof event !== "object" || Array.isArray(event)) throw new Error("イベントの形が正しくありません");
  const { kind, created_at, tags, content } = event;
  if (!Number.isInteger(kind) || kind < 0 || kind > 65535) throw new Error("イベントの kind が正しくありません");
  if (!Number.isSafeInteger(created_at) || created_at < 0) throw new Error("イベントの時刻が正しくありません");
  if (typeof content !== "string" || content.length > MAX_CONTENT) throw new Error("イベントの本文が正しくありません");
  if (!Array.isArray(tags) || tags.length > MAX_TAGS) throw new Error("イベントのタグが正しくありません");
  let total = 0;
  const clean = tags.map((tag) => {
    if (!Array.isArray(tag) || tag.length > MAX_TAG_ITEMS) throw new Error("イベントのタグが正しくありません");
    return tag.map((item) => {
      if (typeof item !== "string" || item.length > MAX_TAG_ITEM) throw new Error("イベントのタグが正しくありません");
      total += item.length;
      if (total > MAX_TAGS_TOTAL) throw new Error("イベントのタグが大きすぎます");
      return item;
    });
  });
  if (event.pubkey !== undefined && event.pubkey !== pubkey) throw new Error("ほかの人のイベントには署名しません");
  return { kind, created_at, tags: clean, content };
}

/** 署名だけを返す（NDK の NDKPrivateKeySigner.sign と同じ） */
function signEvent(sk, event) {
  return finalizeEvent(checkEvent(event, pubkeyOf(sk)), sk).sig;
}

/** 方式は nip44 か nip04（指定がなければ nip04。NDK と同じ） */
function schemeOf(scheme) {
  if (scheme === undefined || scheme === null || scheme === "nip04") return "nip04";
  if (scheme === "nip44") return "nip44";
  throw new Error("暗号化の方式が正しくありません");
}

function encryptFor(sk, peer, text, scheme) {
  checkPubkey(peer, "相手の公開鍵");
  if (typeof text !== "string" || text.length > MAX_PLAINTEXT) throw new Error("暗号化する文が大きすぎます");
  if (schemeOf(scheme) === "nip44") return nip44.v2.encrypt(text, nip44.v2.utils.getConversationKey(sk, peer));
  return nip04.encrypt(sk, peer, text);
}

function decryptFrom(sk, peer, ciphertext, scheme) {
  checkPubkey(peer, "相手の公開鍵");
  if (typeof ciphertext !== "string" || ciphertext.length > MAX_CIPHERTEXT) throw new Error("暗号文が大きすぎます");
  if (schemeOf(scheme) === "nip44") return nip44.v2.decrypt(ciphertext, nip44.v2.utils.getConversationKey(sk, peer));
  return nip04.decrypt(sk, peer, ciphertext);
}

module.exports = { parseNsec, pubkeyOf, checkPubkey, checkEvent, signEvent, encryptFor, decryptFrom };
