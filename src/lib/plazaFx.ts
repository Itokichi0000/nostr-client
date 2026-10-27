// 広場（components/plaza）の演出の合図。リアクション・Zap が「本当に送れたとき」だけ知らせる
// （押した瞬間ではなく、リレーが受け取った・支払いが済んだあと。失敗・取り消しでは何も出さない）。
// 送る側（actions.ts の reactTo・wallet.ts の Zap）はここに知らせるだけで、広場があるかどうかは知らない
export type PlazaFx =
  | { kind: "react"; eventId: string; pubkey: string; label: string; at: number }
  | { kind: "zap"; eventId?: string; pubkey: string; sats: number; at: number };

type Listener = (fx: PlazaFx) => void;
const listeners = new Set<Listener>();

export function emitPlazaFx(fx: PlazaFx) {
  // 聞き手の側で外して付け直しても回り続けないよう、写しを回す
  for (const l of [...listeners]) l(fx);
}

/** 合図を聞く。返り値で聞くのをやめる */
export function onPlazaFx(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
