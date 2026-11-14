// 漫画・お笑いのリアクション：「草」が生える・座布団一枚・ハリセン（なんでやねん）・ちゃぶ台返し。
// 中身はどれも、ほかのクライアントでも意味が通る形にする（「草」は kind 7 の文字そのまま、座布団・ハリセンは NIP-30 のカスタム絵文字）
import { useCallback, useSyncExternalStore } from "react";

import { ZABUTON_CONTENT } from "./zabuton";
import { t } from "@/i18n";

/** 「草」（kind 7 の中身。文字そのまま） */
export const KUSA = "草"; // i18n-ignore（送る中身）

/** ハリセン（なんでやねん）。NIP-30 のカスタム絵文字 */
export const HARISEN_CODE = "noroshi_harisen";
export const HARISEN_CONTENT = `:${HARISEN_CODE}:`;

/** お笑いの並び（ピッカーの「お笑い」）に出すスタンプの名前 */
export const COMEDY_STAMP_IDS = ["zabuton", "harisen"];
/** 漫画の効果音の文字スタンプ（scripts/stamps/moji.mjs の manga: true） */
export const MANGA_STAMP_IDS = ["moji_gogogo", "moji_doon", "moji_shiin", "moji_kiraan", "moji_zawa", "moji_baan", "moji_doki", "moji_gaan"];

/** 草の生え方：1〜9 はちょろっと、10 から草原、100 から大草原 */
export type KusaStage = { size: "sprout" | "field" | "wide"; word: string };
// 段階ごとに同じものを返す（描くたびに新しいものを返すと、草の絵を毎回描き直していた）。word は出すところで t(word) する
const WIDE: KusaStage = { size: "wide", word: "大草原" }; // i18n-ignore
const FIELD: KusaStage = { size: "field", word: "草原" }; // i18n-ignore
const SPROUT: KusaStage = { size: "sprout", word: "草" }; // i18n-ignore
export function kusaStage(n: number): KusaStage {
  if (n >= 100) return WIDE;
  if (n >= 10) return FIELD;
  return SPROUT;
}

/** 取り消したときの知らせ（座布団は「座布団没収」） */
export function undoWord(label: string, shown: string): string {
  return label === ZABUTON_CONTENT ? t("座布団没収！") : t("{label} を取り消しました", { label: shown });
}

// ─── 投稿ごとの、1 回きりの演出（ハリセンで揺れる・ちゃぶ台返し） ───
// 一覧の行ごとに見張るので、行の数だけ全部を起こさないよう、投稿の id ごとに聞き手を分ける

export type NoteFx = { shake: number; flip: number };
const NONE: NoteFx = { shake: 0, flip: 0 };
const state = new Map<string, NoteFx>();
const listeners = new Map<string, Set<() => void>>();

function bump(id: string, key: keyof NoteFx) {
  const prev = state.get(id) ?? NONE;
  state.delete(id);
  state.set(id, { ...prev, [key]: prev[key] + 1 });
  // 覚えておくのは最近の 100 件まで
  if (state.size > 100) state.delete(state.keys().next().value as string);
  for (const fn of [...(listeners.get(id) ?? [])]) fn();
}

/** ハリセンを送った投稿を、バシッと横に揺らす */
export function smackNote(id: string) {
  bump(id, "shake");
}

/** ちゃぶ台をひっくり返す。その投稿が画面に出ていれば true（出ていなければ演出を待たずに消してよい） */
export function flipTable(id: string): boolean {
  const shown = (listeners.get(id)?.size ?? 0) > 0;
  if (shown) bump(id, "flip");
  return shown;
}

/** その投稿の演出の回数（増えたら 1 回動かす） */
export function useNoteFx(id: string): NoteFx {
  const subscribe = useCallback(
    (fn: () => void) => {
      let set = listeners.get(id);
      if (!set) listeners.set(id, (set = new Set()));
      set.add(fn);
      return () => {
        set.delete(fn);
        if (set.size === 0) listeners.delete(id);
      };
    },
    [id],
  );
  const get = useCallback(() => state.get(id) ?? NONE, [id]);
  return useSyncExternalStore(subscribe, get, get);
}

/** ちゃぶ台返しの演出の長さ（このあとで削除を送る） */
export const CHABUDAI_MS = 800;
