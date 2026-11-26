// 署名アプリ（NIP-46）・ブラウザ拡張（NIP-07）が返した署名を、送る前に確かめる。
// NDK は返ってきた署名（sig）だけを受け取り、頼んだイベントに合っているかを見ない。署名アプリが別の鍵とつながっていた・
// 拡張のアカウントが切り替わっていた・署名アプリが時刻を書き換えた、などのときに、正しくない署名のまま送っていた。
// 投稿・いいねは手元では数が増えるのにリレーには残らず、DM は封（kind 13）の署名が壊れたまま「送信済み」になって相手に届かなかった。
// NDK の中で署名するもの（DM の封・リレーの認証・Zap のリクエスト）もここを通る
import { NDKNip07Signer, NDKNip46Signer, type NostrEvent } from "@nostr-dev-kit/ndk";
import { getEventHash, verifyEvent } from "nostr-tools/pure";
import { t } from "@/i18n";
import { UnlockDeclinedError } from "./keyUnlock";

/** 本人が署名アプリで断った（NIP-46・NIP-55）。DM の復号はこれを受けて残りを後回しにする（UnlockDeclinedError の仲間） */
export class SignerRejectedError extends UnlockDeclinedError {
  constructor() {
    super();
    this.message = t("署名アプリで拒否されました");
  }
}

/** 署名アプリが返したエラーの文（NDK は文字列のまま投げる）。断ったのか、ほかのエラーかを見分ける */
const REJECTED = /reject|denied|declin|refus|cancel|not allowed|unauthori|forbidden/i;

/**
 * NIP-46 の署名アプリが返したエラーを、読める形にする。
 * 断ったものは「拒否されました」、ほかは「署名アプリがエラーを返しました：…」（握りつぶさずに出す）
 */
export function nip46Failure(e: unknown): Error {
  if (e instanceof Error) return e;
  const text = typeof e === "string" ? e.slice(0, 400).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200) : "";
  if (text && REJECTED.test(text)) return new SignerRejectedError();
  return new Error(text ? t("署名アプリがエラーを返しました：{msg}", { msg: text }) : t("署名アプリがエラーを返しました"));
}

export class SignatureMismatchError extends Error {
  constructor(who: "remote" | "extension") {
    super(
      who === "remote"
        ? t("署名アプリが返した署名が、このアカウントのものと合いません。署名アプリが同じアカウント（鍵）につながっているか確かめてください")
        : t("ブラウザ拡張が返した署名が、このアカウントのものと合いません。拡張で選んでいるアカウントを確かめてください"),
    );
  }
}

/** 頼んだイベント（event）に対して、sig が正しい署名か */
export function signatureMatches(event: NostrEvent, sig: unknown): boolean {
  if (typeof sig !== "string" || !/^[0-9a-f]{128}$/i.test(sig)) return false;
  if (typeof event.pubkey !== "string" || !/^[0-9a-f]{64}$/.test(event.pubkey) || typeof event.kind !== "number") return false;
  try {
    const raw = { kind: event.kind, created_at: event.created_at, tags: event.tags, content: event.content, pubkey: event.pubkey };
    const id = getEventHash(raw);
    // verifyEvent は渡したものに「確かめ済み」の印を付けるので、写しを渡す
    return verifyEvent({ ...raw, id, sig: sig.toLowerCase() });
  } catch {
    return false;
  }
}

type Signs = { sign: (event: NostrEvent) => Promise<string> };

function guard(proto: Signs, who: "remote" | "extension") {
  const original = proto.sign;
  if (typeof original !== "function") return;
  proto.sign = async function (this: Signs, event: NostrEvent) {
    const sig = await original.call(this, event);
    if (!signatureMatches(event, sig)) throw new SignatureMismatchError(who);
    return sig;
  };
}

guard(NDKNip46Signer.prototype as unknown as Signs, "remote");
guard(NDKNip07Signer.prototype as unknown as Signs, "extension");

// NIP-46 の署名・暗号化・復号で、署名アプリが返したエラー（文字列）を読める形にする（断ったときは「拒否されました」）
type Rpcs = Record<"sign" | "encrypt" | "decrypt", (...args: unknown[]) => Promise<unknown>>;
const nip46 = NDKNip46Signer.prototype as unknown as Rpcs;
for (const name of ["sign", "encrypt", "decrypt"] as const) {
  const original = nip46[name];
  if (typeof original !== "function") continue;
  nip46[name] = async function (this: unknown, ...args: unknown[]) {
    try {
      return await original.apply(this, args);
    } catch (e) {
      throw nip46Failure(e);
    }
  };
}
