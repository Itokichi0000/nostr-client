// 表示モードの登録。同じ投稿の一覧（useNoteFeed が返す NoteFeed）を、いくつもの見た目で描けるようにするしくみ。
// 「データを取る」のは今までどおり useNoteFeed、「描く」のがモードの部品。モードは遊び機能のフラグ（lib/play/features.ts の
// kind "mode"）でオン・オフし、フィードごとに選んだものを覚える（lib/play/flags.ts の modes）。
//
// モードを足すとき：
// - lib/play/features.ts に kind "mode"・初期オフの機能を足す
// - ここに registerViewMode({ id, label, icon, play: 機能の id, Component }) を 1 行足す（ファイルのいちばん下）
// - 部品は NoteFeed を受け取って描くだけ（自分で購読しない）。人の名前・アイコンと一緒に出す投稿は useVerifiedOnly を通す
//   （ホームの一覧は verifyOnShow。CLAUDE.md 10-77 章）。反応の数が要るなら feed.statsByView に見えている id を渡す
// - 投稿を押したら、ふつうのスレッドの画面（/thread/<id>）を開く（どのモードからも、通常の表示に戻れるように）
// - ミュート・安全の設定・消した投稿・期限切れは、タイムライン（NoteList）と同じものを通す
import type { ComponentType } from "react";

import type { IconName } from "../icons/Icon";
import type { NoteFeed } from "@/nostr/useNoteFeed";

export type ViewModeProps = { feed: NoteFeed; feedId: string };

export type ViewMode = {
  id: string;
  /** 名前（日本語のまま。出すところで t() を通す） */
  label: string;
  icon: IconName;
  /** 遊び機能の id（オンのときだけ選べる）。省くと、いつも選べる */
  play?: string;
  /** 描く部品。省くと、もとのタイムライン（ModeHost に渡した children）を描く */
  Component?: ComponentType<ViewModeProps>;
};

export const TIMELINE_MODE = "timeline";

const MODES: ViewMode[] = [{ id: TIMELINE_MODE, label: "タイムライン", icon: "list" }]; // i18n-ignore

export function registerViewMode(mode: ViewMode) {
  if (!MODES.some((m) => m.id === mode.id)) MODES.push(mode);
}

export const viewModes = (): readonly ViewMode[] => MODES;
