// 投稿の表示の「遊び」の登録。独自のタグの付いた投稿（スクラッチ・手紙・サイコロ・効果音など）を、Noroshi では遊びの形で出す。
// 投稿の本文（NoteMain）を直に書き換えずに、ここへ登録する。機能がオフ・知らない印のときは、ふつうの投稿として出る。
//
// 足すとき：
// - このフォルダに 1 機能 1 ファイルを作り、registerNotePlay({...}) を呼ぶ。index.ts に import を 1 行足す
// - match は、一覧の行ごとに呼ばれる。タグを 1 回見るだけの軽い関数にする（本文を正規表現でなめない・取りに行かない）
// - Wrap は本文を包む（children がふつうの本文）。Badge は本文の下の小さな札
// - 一覧の行の中に、ずっと動くもの・Reanimated の部品を置かない（CLAUDE.md 10-63 章）。演出は押したとき・1 回だけ（playFx）
// - 他人が書いたタグの値は、形と長さを確かめてから使う。確かめずに受け取った投稿を土台にしない（verified()）
import type { ComponentType, ReactNode } from "react";
import type { NDKEvent } from "@nostr-dev-kit/ndk";

export type NotePlayProps = { event: NDKEvent; focus?: boolean };

export type NotePlay = {
  id: string;
  /** 遊び機能の id（lib/play/features.ts。オンのときだけ働く） */
  flag: string;
  match: (event: NDKEvent) => boolean;
  Wrap?: ComponentType<NotePlayProps & { children: ReactNode }>;
  Badge?: ComponentType<NotePlayProps>;
};

const PLAYS: NotePlay[] = [];

export function registerNotePlay(play: NotePlay) {
  if (!PLAYS.some((p) => p.id === play.id)) PLAYS.push(play);
}

export const notePlays = (): readonly NotePlay[] => PLAYS;
