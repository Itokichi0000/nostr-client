// アプリの機能の一覧。スマホのメニュー（マイページのタブ）と、パソコンの左のメニュー（もっと見る）で同じものを使う
import type { IconName } from "@/components/icons/Icon";

export type MenuItem = {
  path: string;
  label: string;
  icon: IconName;
  /** スマホのメニューで名前の下に出す、ひとことの説明 */
  desc: string;
  /** スマホのメニューのアイコンの地の色（機能ごとに変えて、見分けやすくする。白いアイコンをのせる） */
  color: string;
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
      { path: "/saved", label: "ブックマーク", icon: "bookmark", desc: "あとで読むために取っておいた投稿", color: "#ff9f0a", sign: true },
      // Amethyst・リスト：人のリスト（NIP-51 kind 30000）
      { path: "/lists", label: "人のリスト", icon: "users", desc: "好きな人を集めて、ホームのフィードにする", color: "#3d8bfd", sign: true },
      { path: "/footprints", label: "足あと", icon: "footprints", desc: "プロフィールを見に来た人", color: "#ff6b8a", sign: true, badge: "footprints" },
      { path: "/story-archive", label: "Kemuri の記録", icon: "clock", desc: "上げた Kemuri（ストーリー）と、見た人", color: "#9b6cf0" },
      { path: "/badges", label: "バッジを贈る", icon: "award", desc: "バッジを作って、だれかに贈る", color: "#e6a800", sign: true },
      { path: "/settings?section=safety", label: "安全（スパム対策）", icon: "shield", desc: "知らない人・スパムを止める、籠城モード", color: "#4f6b8a" },
    ],
  },
  {
    title: "見つける",
    items: [
      { path: "/discover", label: "おすすめの人", icon: "compass", desc: "つながりから、新しい人を見つける", color: "#2f8cf0", phoneOnly: true },
      { path: "/web", label: "Web（nsite）", icon: "globe", desc: "Nostr に置かれたサイトを見る", color: "#17a2b8" },
      { path: "/constellation", label: "星座", icon: "story", desc: "よく反応しあう人を、星空で見る", color: "#5b5bd6" },
      // Amethyst・記事と予定：長い記事（NIP-23）を読む・書く
      { path: "/articles", label: "記事", icon: "article", desc: "長い記事を読む・書く（下書きも）", color: "#c2410c" },
      { path: "/help", label: "使い方", icon: "article", desc: "Noroshi の使い方と、よくある質問", color: "#ff7a2f" },
    ],
  },
  {
    title: "集まる",
    items: [
      { path: "/communities", label: "コミュニティ", icon: "users", desc: "テーマごとの掲示板", color: "#17b26a" },
      { path: "/groups", label: "グループ", icon: "hash", desc: "みんなで話すチャットの部屋", color: "#0f9d8a" },
      // 公開のチャンネル（NIP-28。Amethyst・絵文字とフィード）
      { path: "/channels", label: "チャンネル", icon: "megaphone", desc: "だれでも読めて書ける、公開のおしゃべり", color: "#3a7bd5" },
      { path: "/events", label: "イベント", icon: "calendar", desc: "集まり・勉強会などの予定", color: "#f2545b" },
      { path: "/live", label: "ライブ", icon: "live", desc: "いま配信している人", color: "#e5484d" },
      { path: "/oogiri", label: "大喜利", icon: "smile", desc: "お題に答えて、座布団を集める", color: "#7a4aa8" },
    ],
  },
  // 季節と行事・神社（まとまり 3・4）
  {
    title: "和のたのしみ",
    items: [
      { path: "/omikuji", label: "おみくじ", icon: "hand", desc: "1 日 1 回、今日の運勢を占う", color: "#d9342b" },
      { path: "/goshuin", label: "御朱印帳", icon: "pencil", desc: "名刺を交換した人の御朱印がたまる", color: "#b8452f" },
      { path: "/wishes", label: "絵馬とだるま", icon: "target", desc: "願いごとと目標をプロフィールに飾る", color: "#c98a2e", sign: true },
    ],
  },
];
