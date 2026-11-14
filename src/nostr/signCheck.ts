// 署名アプリ（NIP-46）・ブラウザ拡張（NIP-07）が返した署名を、送る前に確かめる。
// NDK は返ってきた署名（sig）だけを受け取り、頼んだイベントに合っているかを見ない。署名アプリが別の鍵とつながっていた・
// 拡張のアカウントが切り替わっていた・署名アプリが時刻を書き換えた、などのときに、正しくない署名のまま送っていた。
// 投稿・いいねは手元では数が増えるのにリレーには残らず、DM は封（kind 13）の署名が壊れたまま「送信済み」になって相手に届かなかった。
// NDK の中で署名するもの（DM の封・リレーの認証・Zap のリクエスト）もここを通る
import { NDKNip07Signer, NDKNip46Signer, type NostrEvent } from "@nostr-dev-kit/ndk";
import { getEventHash, verifyEvent } from "nostr-tools/pure";
import { t } from "@/i18n";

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
