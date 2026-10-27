// アプリの機能の一覧。スマホのメニュー（マイページのタブ）と、パソコンの左のメニュー（もっと見る）で同じものを使う
import type { IconName } from "@/components/icons/Icon";

export type MenuItem = {
  path: string;
  label: string;
  icon: IconName;
  /** 署名方式でログインしていないと使えない（読み取り専用では、押したらわけを出す） */
  sign?: boolean;
  /** スマホのメニューだけに出す（パソコンでは右の列など、ほかの場所から開ける） */
  phoneOnly?: boolean;
  /** 新しいものの数を出す（足あと） */
  badge?: "footprints";
};

export type MenuSection = { title: string; items: MenuItem[] };

// ほかの場所から開けるものは並べない（重ねて出さない）：
//   さがす・ハイライト … ホームの上（パソコンは左のメニュー）／下書き・予約送信 … 投稿画面／スタンプ … 絵文字の一覧／
//   けむり・親しい友達 … ホームのけむりの列（けむりの記録は列の「あなた」の長押しからも開くが、見つけにくいのでここにも置く）／Web・ブックマーク … パソコンは左のメニュー（スマホはここだけ）／
//   いいね … プロフィールの「いいね」タブ
export const MENU_SECTIONS: MenuSection[] = [
  {
    title: "自分のもの",
    items: [
      { path: "/saved", label: "ブックマーク", icon: "bookmark", sign: true },
      { path: "/footprints", label: "足あと", icon: "footprints", sign: true, badge: "footprints" },
      { path: "/story-archive", label: "けむりの記録", icon: "clock" },
      { path: "/badges", label: "バッジを贈る", icon: "award", sign: true },
    ],
  },
  {
    title: "見つける",
    items: [
      { path: "/discover", label: "おすすめの人", icon: "compass", phoneOnly: true },
      { path: "/web", label: "Web（nsite）", icon: "globe" },
      { path: "/constellation", label: "星座", icon: "story" },
    ],
  },
  {
    title: "集まる",
    items: [
      { path: "/communities", label: "コミュニティ", icon: "users" },
      { path: "/groups", label: "グループ", icon: "hash" },
      { path: "/events", label: "イベント", icon: "calendar" },
      { path: "/live", label: "ライブ", icon: "live" },
    ],
  },
];
