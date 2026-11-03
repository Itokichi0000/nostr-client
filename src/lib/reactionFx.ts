import { create } from "zustand";

// いま自分がリアクションした投稿（Misskey のように、押したリアクションをぽんと弾ませるため）。
// リアクションのボタンが新しく現れたときも、押した直後なら弾ませる
const recent = new Map<string, number>();

export function markReacted(id: string) {
  recent.set(id, Date.now());
  if (recent.size > 50) recent.delete(recent.keys().next().value as string);
}

/** 3 秒以内に自分がリアクションした投稿か */
export function justReacted(id: string): boolean {
  const at = recent.get(id);
  return at !== undefined && Date.now() - at < 3000;
}

/**
 * 払えた Zap（投稿の id → 金額と払えた時刻）。⚡ のボタンから「+21」を浮かべるためのもの。
 * 入れるのは、本当に払えたあと（wallet.ts の sendZap・受領が届いた zap.tsx）だけ。押した瞬間には入れない
 */
export const useZapFx = create<{ byId: Record<string, { sats: number; at: number }> }>(() => ({ byId: {} }));

export function markZapped(id: string, sats: number) {
  useZapFx.setState((s) => {
    const byId = { ...s.byId, [id]: { sats, at: Date.now() } };
    // 古いものから忘れる（浮かべるのは払えた直後だけなので、たくさんは覚えない）
    const keys = Object.keys(byId);
    for (const k of keys.slice(0, Math.max(0, keys.length - 20))) delete byId[k];
    return { byId };
  });
}

/** 払えてから、これより前のものは浮かべない（Zap の画面を閉じて戻るあいだに見えるように、少し長め） */
export const ZAP_FX_MS = 2500;

/** 払えたばかりの Zap か（「+21」を浮かべるかどうか） */
export function recentZap(z: { at: number }): boolean {
  return Date.now() - z.at < ZAP_FX_MS;
}

/** 送れなかった操作の種類（投稿の下のどのボタンを揺らすか） */
export type FailKind = "react" | "repost" | "zap";

/**
 * 送れなかった操作（投稿の id → 何が・いつ）。押した瞬間に足した数を戻したあと、そのボタンを小さく横に揺らして
 * 「届かなかったので元に戻った」を見せる（知らせの文と「ブブッ」はそのまま）。入れるのは、本当に失敗したとき（runAction の onFail）だけ
 */
export const useFailFx = create<{ byId: Record<string, { kind: FailKind; at: number }> }>(() => ({ byId: {} }));

export function markFailed(id: string, kind: FailKind) {
  useFailFx.setState((s) => {
    const byId = { ...s.byId, [id]: { kind, at: Date.now() } };
    // 古いものから忘れる（揺らすのは失敗した直後だけ）
    const keys = Object.keys(byId);
    for (const k of keys.slice(0, Math.max(0, keys.length - 20))) delete byId[k];
    return { byId };
  });
}
