// プロフィールに足す「遊びのカード」の登録（ゲストブック・紹介文・トップ 8・育つ焚き火・実績など）。
// プロフィール（ProfileView）を直に書き換えずに、ここへ登録する。機能がオフのときは何も出ない。
//
// 足すとき：
// - このフォルダに 1 機能 1 ファイルを作り、registerProfileCard({...}) を呼ぶ。index.ts に import を 1 行足す
// - カードは CardBox（components/profile/CardParts.tsx）で作る。中身がないときは null を返す（空のカードを出さない）
// - プロフィールを開くたびに重い問い合わせをしない（数えるだけの購読は skipVerification・dontSaveToCache、結果は 10 分おぼえる。
//   人の名前と一緒に出すものは verified() を通す。CLAUDE.md 10-68 章）
// - mine: "only" は自分のプロフィールだけ、"never" は人のプロフィールだけに出す
import type { ComponentType } from "react";

export type ProfileCardProps = { pubkey: string; isMe: boolean };

export type ProfileCard = {
  id: string;
  /** 遊び機能の id（lib/play/features.ts） */
  flag: string;
  /** 並べる順（小さいほど上。前からあるカードの下に並ぶ） */
  order: number;
  mine?: "only" | "never";
  Card: ComponentType<ProfileCardProps>;
};

const CARDS: ProfileCard[] = [];

export function registerProfileCard(card: ProfileCard) {
  if (CARDS.some((c) => c.id === card.id)) return;
  CARDS.push(card);
  CARDS.sort((a, b) => a.order - b.order);
}

export const profileCards = (): readonly ProfileCard[] => CARDS;
