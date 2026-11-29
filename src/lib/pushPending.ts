// 通知サーバーから端末の登録を消せなかったとき（ログアウトのときに署名を断った・署名アプリが返事をしなかった）の記録。
// 消すには、その端末を登録した公開鍵の署名（NIP-98）が要る。前は失敗しても端末のトークンを忘れてしまい、サーバーは前の
// アカウントの通知をこの端末に送り続けた。いまは記録を残し、あとで片づける（push.ts）：
// - 同じトークンの登録（POST）がうまくいった：サーバーの登録はそちらに付け替わったので、記録は要らない
// - 記録の公開鍵で署名できるようになった（同じアカウントで入り直した）：古いトークンが違えば、その登録を消し直す
// サーバーはしばらく登録し直していない端末を外す（60 日。server/src/index.js）ので、それより古い記録は捨てる

export type PendingDelete = { token: string; pubkey: string; at: number };

const HEX64 = /^[0-9a-f]{64}$/;
export const PENDING_TTL_MS = 60 * 24 * 3600_000;

export function parsePending(raw: string | null, now = Date.now()): PendingDelete | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<PendingDelete>;
    if (typeof p?.token !== "string" || !p.token || typeof p.pubkey !== "string" || !HEX64.test(p.pubkey) || typeof p.at !== "number") return null;
    if (now - p.at > PENDING_TTL_MS) return null;
    return { token: p.token, pubkey: p.pubkey, at: p.at };
  } catch {
    return null;
  }
}

/** 登録（POST）がうまくいったあとの記録（同じトークンなら、もう要らない） */
export function pendingAfterRegister(p: PendingDelete | null, registeredToken: string): PendingDelete | null {
  return p && p.token !== registeredToken ? p : null;
}

/** いまの署名者で、記録の登録を消し直せるか（記録の公開鍵で署名でき、いまのトークンとは違う登録） */
export function canRetryDelete(p: PendingDelete | null, signerPubkey: string | null | undefined, currentToken: string | null): boolean {
  return !!p && p.pubkey === signerPubkey && p.token !== currentToken;
}
