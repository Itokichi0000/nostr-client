// アプリの機能の一覧。スマホのメニュー（マイページのタブ）と、パソコンの左のメニュー（もっと見る）で同じものを使う
import type { IconName } from "@/components/icons/Icon";

export type MenuItem = {
  path: string;
  /** 名前（読み上げ・パソコンの左のメニューにも使う） */
  label: string;
  /** スマホのマス目に出す短い名前（なければ label） */
  short?: string;
  /** スマホのマス目で名前の下に出す、ほんのひとこと（8 文字くらいまで） */
  tag: string;
  icon: IconName;
  /** ひとことの説明（読み上げのヒント） */
  desc: string;
  /** アイコンの地の色（機能ごとに変えて、見分けやすくする。白いアイコンをのせる） */
  color: string;
  /** 署名方式でログインしていないと使えない（読み取り専用では、押したらわけを出す） */
  sign?: boolean;
  /** スマホのメニューだけに出す（パソコンでは右の列など、ほかの場所から開ける） */
  phoneOnly?: boolean;
  /** 新しいものの数を出す（足あと） */
  badge?: "footprints";
};

export type MenuSection = { title: string; items: MenuItem[] };

// 2026-11-01 本人の依頼「メニューをもっとわかりやすく。そもそも多すぎ？」で、長い一覧をやめて 4 列のマス目にし、数を絞った。
// ほかの場所から開けるものは並べない（重ねて出さない）：
//   さがす・ハイライト … ホームの上（パソコンは左のメニュー）／下書き・予約送信 … 投稿画面／スタンプ … 絵文字の一覧／
//   けむり・親しい友達 … ホームのけむりの列／いいね … プロフィールの「いいね」タブ／
//   使い方 … 左上の Noroshi と、メニューのいちばん下の札／安全（スパム対策）・ホームの並び・アカウントの切り替え … いちばん下の札（設定・マイページからも）
// 設定は、マス目のいちばん初め（2026-11-02 にメニューへ戻した。マイページの右上からも開ける）
export const MENU_SECTIONS: MenuSection[] = [
  {
    title: "自分のもの",
    items: [
      // 2026-11-02 本人の依頼「設定の項目はメニューに入れるべき」。マイページの右上の歯車からも開ける。
      // パソコンの左のメニューは上の並びに「設定」があるので、「もっと見る」には重ねて出さない（WideFrame が除く）
      { path: "/settings", label: "設定", tag: "見た目・通知など", icon: "gear", desc: "見た目・通知・アカウント・リレーなどを変える", color: "#64748b" },
      { path: "/saved", label: "ブックマーク", tag: "取っておいた", icon: "bookmark", desc: "あとで読むために取っておいた投稿", color: "#ff9f0a", sign: true },
      { path: "/footprints", label: "足あと", tag: "見に来た人", icon: "footprints", desc: "プロフィールを見に来た人", color: "#ff6b8a", sign: true, badge: "footprints" },
      // Amethyst・リスト：人のリスト（NIP-51 kind 30000）
      { path: "/lists", label: "人のリスト", short: "リスト", tag: "好きな人を集める", icon: "users", desc: "好きな人を集めて、ホームのフィードにする", color: "#3d8bfd", sign: true },
      { path: "/badges", label: "バッジ", tag: "もらう・贈る", icon: "award", desc: "もらった・作った・贈ったバッジ、さがす", color: "#e6a800" },
      { path: "/story-archive", label: "Kemuri の記録", short: "Kemuri記録", tag: "上げた・見た人", icon: "clock", desc: "上げた Kemuri（ストーリー）と、見た人", color: "#9b6cf0" },
    ],
  },
  {
    title: "みんなで話す",
    items: [
      { path: "/communities", label: "コミュニティ", tag: "テーマの掲示板", icon: "users", desc: "テーマごとの掲示板", color: "#17b26a" },
      { path: "/groups", label: "グループ", tag: "チャットの部屋", icon: "hash", desc: "みんなで話すチャットの部屋", color: "#0f9d8a" },
      // Marmot（MLS を Nostr の上で使う、端から端まで暗号化したグループチャット。White Noise などと話せる）
      { path: "/marmot", label: "Marmot のグループ", short: "Marmot", tag: "暗号化グループ", icon: "shield", desc: "MLS で端から端まで暗号化したグループチャット", color: "#6d5bd0" },
      // 公開のチャンネル（NIP-28。Amethyst・絵文字とフィード）
      { path: "/channels", label: "チャンネル", tag: "公開のおしゃべり", icon: "megaphone", desc: "だれでも読めて書ける、公開のおしゃべり", color: "#3a7bd5" },
      { path: "/events", label: "イベント", tag: "集まりの予定", icon: "calendar", desc: "集まり・勉強会などの予定", color: "#f2545b" },
      { path: "/live", label: "ライブ", tag: "いま配信中", icon: "live", desc: "いま配信している人", color: "#e5484d" },
      { path: "/oogiri", label: "大喜利", tag: "座布団を集める", icon: "smile", desc: "お題に答えて、座布団を集める", color: "#7a4aa8" },
    ],
  },
  {
    title: "見つける・読む",
    items: [
      { path: "/discover", label: "おすすめの人", short: "おすすめ", tag: "新しい人", icon: "compass", desc: "つながりから、新しい人を見つける", color: "#2f8cf0", phoneOnly: true },
      { path: "/constellation", label: "星座", tag: "仲よしの星空", icon: "story", desc: "よく反応しあう人を、星空で見る", color: "#5b5bd6" },
      // Amethyst・記事と予定：長い記事（NIP-23）を読む・書く
      { path: "/articles", label: "記事", tag: "長い文を読む", icon: "article", desc: "長い記事を読む・書く（下書きも）", color: "#c2410c" },
      { path: "/web", label: "Web（nsite）", short: "Web", tag: "Nostr のサイト", icon: "globe", desc: "Nostr に置かれたサイトを見る", color: "#17a2b8" },
    ],
  },
  // 季節と行事・神社（まとまり 3・4）
  {
    title: "和のたのしみ",
    items: [
      { path: "/omikuji", label: "おみくじ", tag: "今日の運勢", icon: "hand", desc: "1 日 1 回、今日の運勢を占う", color: "#d9342b" },
      { path: "/goshuin", label: "御朱印帳", tag: "会った人の印", icon: "pencil", desc: "名刺を交換した人の御朱印がたまる", color: "#b8452f" },
      { path: "/wishes", label: "絵馬とだるま", short: "絵馬・だるま", tag: "願いと目標", icon: "target", desc: "願いごとと目標をプロフィールに飾る", color: "#c98a2e", sign: true },
    ],
  },
];
