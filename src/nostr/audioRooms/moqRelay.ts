// 声のサーバーにつなぐ URL と、「話している」の決め方。Web 版（moqTransport.web.ts）と iPhone・Android（moqTransport.ts）で同じものを使う。

/** これより大きい声（0〜1 の RMS）を「話している」とする */
export const SPEAKING_LEVEL = 0.02;
/** 話し終えてから印を消すまで */
export const SPEAKING_HOLD_MS = 700;
export const CONNECT_TIMEOUT_MS = 15_000;
/** つながらないまま、これだけたったら切れたことにする（声のサーバーの札は 10 分なので、長く切れたら入り直してもらう） */
export const DOWN_LIMIT_MS = 30_000;

/** 声のサーバーの URL（<streaming>/<名前空間>?jwt=<札>）。名前空間は model.ts の形を通ったもの */
export function moqRelayUrl(server: string, namespace: string, token: string): string {
  let base = server;
  while (base.endsWith("/")) base = base.slice(0, -1);
  return `${base}/${namespace}?jwt=${encodeURIComponent(token)}`;
}
