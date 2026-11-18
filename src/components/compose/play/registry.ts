// 投稿画面の「遊びの札」の登録。スクラッチ・手紙・サイコロのように、投稿に独自のタグを付けたり、打てる文字をしぼったりする
// 遊び機能は、投稿画面（app/compose.tsx）を直に書き換えずに、ここへ登録する。投稿画面は host.tsx を通して使う。
//
// 足すとき：
// - このフォルダに 1 機能 1 ファイルを作り、registerComposePlay({...}) を呼ぶ。index.ts に import を 1 行足す
// - flag は lib/play/features.ts の id（オンのときだけ札が出る）。label は動詞の形の読み上げ（「スクラッチにする」）、short は札の文字
// - 独自のタグは nostr/customEvents.ts の定数を使い、docs/custom-events.md に形を書く
// - apply は「送る直前」に呼ばれる。本文（text。添付の URL が付く前）とタグを受け取り、変えたものを返す。
//   人が打った文を足すとき（合言葉など）は secrets で返す（投稿画面が stopIfSecret に通す）
// - 知らないクライアントで読んでも困らない形にする（本文は読める文のまま・印はタグに）
import type { ComponentType } from "react";

import type { IconName } from "@/components/icons/Icon";

/** 投稿画面のいまの様子（札が、出すかどうか・確かめに使う） */
export type ComposePlayCtx = {
  text: string;
  /** 本文を書き換える（変換のボタンなど） */
  setText: (next: string) => void;
  /** ふつうの新しい投稿（返信・引用・コミュニティ・書き直しでない） */
  plain: boolean;
  isReply: boolean;
  isQuote: boolean;
  /** 投稿するアカウントの公開鍵 */
  author?: string;
  /** 添付の数（置いている途中のものも） */
  mediaCount: number;
};

export type ComposeDraft = { text: string; tags: string[][] };

export type ComposePlay<V = unknown> = {
  id: string;
  /** 遊び機能の id（lib/play/features.ts） */
  flag: string;
  icon: IconName;
  /** 読み上げの名前（動詞の形。日本語のまま。出すところで t() を通す） */
  label: string;
  /** 札の文字（短く） */
  short: string;
  /** いつもオン（札を出さない）。打つ音・送る前の確かめのように、機能がオンならいつも働くもの */
  ambient?: boolean;
  /** 一緒に選べない仲間（同じ group の札は、1 つだけ選べる。あとから選んだものが残る） */
  group?: string;
  /** 選べる場面か（省くと、いつも） */
  available?: (ctx: ComposePlayCtx) => boolean;
  /** オンにしたときの、はじめの値 */
  initial?: () => V;
  /** 札をオンにしたときに、入力欄の下に出す部品 */
  Panel?: ComponentType<{ value: V; onChange: (next: V) => void; ctx: ComposePlayCtx }>;
  /** 打った文をしぼる（絵文字だけ・21 文字まで、など）。返した文が入力欄に入る */
  filterText?: (next: string, value: V, prev: string) => string;
  /** 1 文字打つたびに呼ぶ（打つ音など。重いことをしない） */
  onType?: (prev: string, next: string, value: V) => void;
  /** 送る前の確かめ。送れないわけ（日本語のまま）を返すと、知らせを出して止める */
  validate?: (ctx: ComposePlayCtx, value: V) => string | null;
  /** 送る前に本人に確かめる（計算問題など）。false を返すと送らない */
  confirm?: (ctx: ComposePlayCtx, value: V) => Promise<boolean>;
  /** 送る直前：本文とタグを変える */
  apply?: (draft: ComposeDraft, value: V, ctx: ComposePlayCtx) => ComposeDraft | Promise<ComposeDraft>;
  /** 人が打った文（秘密鍵が入っていないかを確かめる分） */
  secrets?: (value: V) => string[];
  /** 連投に分けない（本文を丸ごと 1 つで出すもの） */
  noThread?: boolean;
  /** 送る手はずが済んだあと（記録を付ける・音を鳴らすなど） */
  onSent?: (ctx: ComposePlayCtx, value: V) => void;
};

const PLAYS: ComposePlay[] = [];

export function registerComposePlay<V>(play: ComposePlay<V>) {
  if (!PLAYS.some((p) => p.id === play.id)) PLAYS.push(play as ComposePlay);
}

export const composePlays = (): readonly ComposePlay[] => PLAYS;
