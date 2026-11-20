// アプリの機能の一覧。スマホのメニュー（マイページのタブ）と、パソコンの左のメニュー（もっと見る）で同じものを使う
import type { IconName } from "@/components/icons/Icon";
import { PLAY_SCREENS } from "@/lib/play/screens";

export type MenuItem = {
  path: string;
  /** 名前（読み上げ・パソコンの左のメニューにも使う） */
  label: string;
  /** スマホのマス目に出す短い名前（なければ label） */
  short?: string;
  /** 英語の画面でマス目に出す短い名前（訳のままではマス目に入らないもの） */
  shortEn?: string;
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
  /** 遊び機能の id（lib/play/features.ts）。その機能がオンのときだけ出す */
  play?: string;
};

/** まとまり。pop はポップの着せ替えの淡い地の色（線のアイコンをのせる）、color は「いつもの」の濃い地の色（白いアイコンをのせる） */
export type MenuSection = { title: string; pop: string; color: string; items: MenuItem[] };

/** 訳す文の印（ここでは訳さず、出すところで t() を通す。英語の訳は src/i18n/en/settings.ts） */
const tr = (ja: string) => ja;

// 2026-11-01 本人の依頼「メニューをもっとわかりやすく。そもそも多すぎ？」で数を絞った。
// 2026-11-16 本人の選んだ M1（一覧カード）：1 行に 1 つ、名前を大きく・ひとことの説明つき。色はまとまりごとに 1 色（MenuHome.tsx）
// ほかの場所から開けるものは並べない（重ねて出さない）：
//   さがす・ハイライト … ホームの上（パソコンは左のメニュー）／下書き・予約送信 … 投稿画面／スタンプ … 絵文字の一覧／
//   けむり・親しい友達 … ホームのけむりの列／いいね … プロフィールの「いいね」タブ／
//   使い方 … 左上の Noroshi と、メニューのいちばん下の札／安全（スパム対策）・ホームの並び・アカウントの切り替え … いちばん下の札（設定・マイページからも）
// 設定は、マス目のいちばん初め（2026-11-02 にメニューへ戻した。マイページの右上からも開ける）
export const MENU_SECTIONS: MenuSection[] = [
  {
    title: tr("自分のもの"),
    pop: "#ffe14d",
    color: "#ff9f0a",
    items: [
      // 2026-11-02 本人の依頼「設定の項目はメニューに入れるべき」。マイページの右上の歯車からも開ける。
      // パソコンの左のメニューは上の並びに「設定」があるので、「もっと見る」には重ねて出さない（WideFrame が除く）
      { path: "/settings", label: tr("設定"), tag: tr("見た目・通知など"), icon: "gear", desc: tr("見た目・通知・アカウント・リレーなどを変える"), color: "#64748b" },
      { path: "/saved", label: tr("ブックマーク"), tag: tr("取っておいた"), icon: "bookmark", desc: tr("あとで読むために取っておいた投稿"), color: "#ff9f0a", sign: true },
      { path: "/footprints", label: tr("足あと"), tag: tr("見に来た人"), icon: "footprints", desc: tr("プロフィールを見に来た人"), color: "#ff6b8a", sign: true, badge: "footprints" },
      // Amethyst・リスト：人のリスト（NIP-51 kind 30000）
      { path: "/lists", label: tr("人のリスト"), short: tr("リスト"), tag: tr("好きな人を集める"), icon: "users", desc: tr("好きな人を集めて、ホームのフィードにする"), color: "#3d8bfd", sign: true },
      { path: "/badges", label: tr("バッジ"), tag: tr("もらう・贈る"), icon: "award", desc: tr("もらった・作った・贈ったバッジ、さがす"), color: "#e6a800" },
      { path: "/story-archive", label: tr("Kemuri の記録"), short: tr("Kemuri記録"), tag: tr("上げた・見た人"), icon: "clock", desc: tr("上げた Kemuri（ストーリー）と、見た人"), color: "#9b6cf0" },
    ],
  },
  {
    title: tr("みんなで話す"),
    pop: "#ffc2df",
    color: "#17b26a",
    items: [
      { path: "/communities", label: tr("コミュニティ"), shortEn: "Community", tag: tr("テーマの掲示板"), icon: "users", desc: tr("テーマごとの掲示板"), color: "#17b26a" },
      { path: "/groups", label: tr("グループ"), tag: tr("チャットの部屋"), icon: "hash", desc: tr("みんなで話すチャットの部屋"), color: "#0f9d8a" },
      // Marmot（MLS を Nostr の上で使う、端から端まで暗号化したグループチャット。White Noise などと話せる）
      { path: "/marmot", label: tr("グループチャット"), tag: tr("暗号化"), icon: "shield", desc: tr("暗号化したグループ（Marmot 対応アプリの人と）"), color: "#6d5bd0" },
      // 公開のチャンネル（NIP-28。Amethyst・絵文字とフィード）
      { path: "/channels", label: tr("チャンネル"), tag: tr("公開のおしゃべり"), icon: "megaphone", desc: tr("だれでも読めて書ける、公開のおしゃべり"), color: "#3a7bd5" },
      { path: "/events", label: tr("イベント"), tag: tr("集まりの予定"), icon: "calendar", desc: tr("集まり・勉強会などの予定"), color: "#f2545b" },
      // 音声ルーム（声で話す部屋。Nostr Nests と同じ形の kind 30312）
      { path: "/audio-rooms", label: tr("音声ルーム"), shortEn: "Audio", tag: tr("声で話す部屋"), icon: "mic", desc: tr("声で話す部屋（Nostr Nests の部屋も並ぶ）"), color: "#d6409f" },
      { path: "/live", label: tr("ライブ"), tag: tr("いま配信中"), icon: "live", desc: tr("いま配信している人"), color: "#e5484d" },
    ],
  },
  {
    title: tr("見つける・読む"),
    pop: "#c7f0ff",
    color: "#2f8cf0",
    items: [
      { path: "/discover", label: tr("おすすめの人"), short: tr("おすすめ"), tag: tr("新しい人"), icon: "compass", desc: tr("つながりから、新しい人を見つける"), color: "#2f8cf0", phoneOnly: true },
      { path: "/constellation", label: tr("星座"), tag: tr("仲よしの星空"), icon: "story", desc: tr("よく反応しあう人を、星空で見る"), color: "#5b5bd6" },
      // Amethyst・記事と予定：長い記事（NIP-23）を読む・書く
      { path: "/articles", label: tr("記事"), tag: tr("長い文を読む"), icon: "article", desc: tr("長い記事を読む・書く（下書きも）"), color: "#c2410c" },
      // 遊び機能（初期オフ）：オンにした人のメニューにだけ出す
      { path: "/shorts", label: tr("ショート動画"), short: tr("ショート"), shortEn: "Shorts", tag: tr("縦にはらって見る"), icon: "play", desc: tr("フォローの人の縦の短い動画を、続けて見る"), color: "#ef4444", play: "shorts" },
      { path: "/web", label: tr("Web（nsite）"), short: "Web", tag: tr("Nostr のサイト"), icon: "globe", desc: tr("Nostr に置かれたサイトを見る"), color: "#17a2b8" },
    ],
  },
  // 遊び機能の画面（lib/play/screens.ts）。オンにした機能の分だけ出る（1 つもオンでなければ、このまとまりごと出ない）
  {
    title: tr("遊び場"),
    pop: "#d9f99d",
    color: "#ff3d8b",
    items: PLAY_SCREENS.map((it) => ({ color: "#ff3d8b", ...it })),
  },
];
