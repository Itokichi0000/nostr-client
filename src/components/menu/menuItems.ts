// アプリの機能の一覧。スマホのメニュー（マイページのタブ）と、パソコンの左のメニュー（もっと見る）で同じものを使う
import type { IconName } from "@/components/icons/Icon";

export type MenuItem = {
  path: string;
  label: string;
  icon: IconName;
  /** 署名方式でログインしていないと使えない（読み取り専用では、押したらわけを出す） */
  sign?: boolean;
};

export type MenuSection = { title: string; items: MenuItem[] };

export const MENU_SECTIONS: MenuSection[] = [
  {
    title: "自分のもの",
    items: [
      { path: "/bookmarks", label: "ブックマーク", icon: "bookmark", sign: true },
      { path: "/drafts", label: "下書き", icon: "draft", sign: true },
      { path: "/scheduled", label: "予約送信", icon: "clock", sign: true },
      { path: "/stamps", label: "スタンプ", icon: "smile", sign: true },
      { path: "/collections", label: "コレクション", icon: "layers" },
      { path: "/close-friends", label: "親しい友達", icon: "heart", sign: true },
      { path: "/goal-new", label: "Zap ゴール", icon: "target", sign: true },
      { path: "/story-new", label: "けむり", icon: "flame", sign: true },
    ],
  },
  {
    title: "見つける",
    items: [
      { path: "/search", label: "さがす", icon: "search" },
      { path: "/highlights", label: "ハイライト", icon: "trending" },
      { path: "/discover", label: "おすすめの人", icon: "compass" },
      { path: "/web", label: "Web（nsite）", icon: "globe" },
      { path: "/packs", label: "フォローパック", icon: "user-plus" },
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
  {
    title: "Noroshi だけ",
    items: [
      { path: "/constellation", label: "星座", icon: "story" },
      { path: "/voice", label: "声を上げる", icon: "mic", sign: true },
      { path: "/travel", label: "旅のモード", icon: "map" },
      { path: "/passport", label: "パスポート", icon: "passport" },
    ],
  },
];
