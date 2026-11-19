// 設定のまとまりの表（一覧のまとまり GROUPS・まとまり SECTIONS・よく使う QUICK）。
// 設定を足すときは、どれかのまとまり（SECTIONS）に入れる。id は SettingsSearch.tsx の SETTING_KEYWORDS の鍵と同じ
import { Platform } from "react-native";

import type { SettingsSectionInfo } from "@/components/settings/SettingsSearch";

const isWeb = Platform.OS === "web";
/** 訳す文の印（ここでは訳さず、出すところで t() を通す。鍵は日本語の文） */
const tr = (ja: string) => ja;

type GroupId = "account" | "look" | "notify" | "safety" | "money" | "relay" | "other";

/** 設定の一覧のまとまり（上から順に。アカウントは一覧のいちばん上のカード） */
export const GROUPS: { id: Exclude<GroupId, "account">; title: string }[] = [
  { id: "look", title: tr("見た目と操作") },
  { id: "notify", title: tr("通知") },
  { id: "safety", title: tr("安全とプライバシー") },
  { id: "money", title: tr("ウォレットとリスト") },
  { id: "relay", title: tr("リレーとサーバー") },
  { id: "other", title: tr("そのほか") },
];

type SectionDef = SettingsSectionInfo & { group: GroupId };

/**
 * 設定のまとまり。はじめは一覧だけを出し、押したまとまりだけを開く（1 画面に全部を並べると、長すぎて探せなかった）。
 * 一覧では名前と色の四角だけを出し（説明を並べると読みにくかった）、hint は探すときに使う。
 * color はまとまりごとに変える（同じ色のアイコンが 23 並ぶと見分けられなかった）
 */
export const SECTIONS: SectionDef[] = [
  { id: "account", title: tr("アカウント"), icon: "user", color: "#5e5ce6", hint: tr("ログインのしかた・アカウントの切り替え・ログアウト"), group: "account" },
  { id: "look", title: tr("見た目"), icon: "eye", color: "#7c5cff", hint: tr("テーマ（ライト・ダーク）・色と投稿の見た目・文字の大きさ"), group: "look" },
  { id: "display", title: tr("タイムラインと表示"), icon: "list", color: "#0a84ff", hint: tr("返信を出す・画像を押すまで読まない・リンクのプレビュー・足あと"), group: "look" },
  { id: "posting", title: tr("投稿"), icon: "edit", color: "#ff9f0a", hint: tr("送信の取り消し・書き直しの出し方・下書きをそろえる"), group: "look" },
  { id: "effects", title: isWeb ? tr("音と演出") : tr("音・触覚・演出"), icon: "flame", color: "#ff375f", hint: isWeb ? tr("効果音・Zap の花火・流れ星") : tr("効果音・触覚の強さ・Zap の花火・流れ星"), group: "look" },
  { id: "play", title: tr("遊び機能"), icon: "target", color: "#ff3d8b", hint: tr("演出・遊びの機能をひとつずつオン・オフ"), group: "look" },
  { id: "character", title: tr("のろしくんと口調"), icon: "smile", color: "#e6a800", hint: tr("ゆるキャラを出す・アプリの口調（関西弁・武士・ギャル）"), group: "look" },
  { id: "push", title: tr("プッシュ通知"), icon: "bell", color: "#ff3b30", hint: tr("アプリを閉じているあいだの通知"), group: "notify" },
  { id: "alerts", title: tr("通知の出し方"), icon: "clock", color: "#af52de", hint: tr("おやすみ時間・フォロー中だけ・切った会話"), group: "notify" },
  { id: "keyword", title: tr("キーワード通知"), icon: "search", color: "#34c759", hint: tr("言葉を含む投稿を通知に出す"), group: "notify" },
  { id: "safety", title: tr("安全（スパム対策）"), icon: "shield", color: "#30a46c", hint: tr("知らない人・スパム・通報・籠城モード"), group: "safety" },
  { id: "mute", title: tr("ミュート"), icon: "mute", color: "#7d8592", hint: tr("見たくない人・言葉"), group: "safety" },
  { id: "privacy", title: tr("プライバシーロック"), icon: "lock", color: "#3a7bd5", hint: tr("開くとき・DM を開くときに本人を確かめる"), group: "safety" },
  { id: "wallet", title: tr("ウォレット（NWC）"), icon: "zap", color: "#f7931a", hint: tr("Zap を払うウォレット・金額"), group: "money" },
  { id: "lists", title: tr("ブックマークとリスト"), icon: "bookmark", color: "#3d8bfd", hint: tr("非公開のブックマーク・人のリスト"), group: "money" },
  { id: "relays", title: tr("リレー"), icon: "server", color: "#0f9d8a", hint: tr("このアプリがつなぐリレー"), group: "relay" },
  { id: "nip65", title: tr("自分のリレー一覧"), icon: "globe", color: "#17a2b8", hint: tr("ほかのクライアントにも伝わる一覧（NIP-65）"), group: "relay" },
  { id: "dmRelays", title: tr("DM を受け取るリレー"), icon: "mail", color: "#5856d6", hint: tr("相手が DM を送る先（kind 10050）"), group: "relay" },
  { id: "searchRelays", title: tr("検索のリレー"), icon: "search", color: "#2f8cf0", hint: tr("さがす・キーワード通知に使うリレー（kind 10007）"), group: "relay" },
  { id: "blockedRelays", title: tr("使わないリレー"), icon: "close", color: "#c2410c", hint: tr("これから新しくつながないリレー（NIP-51）"), group: "relay" },
  { id: "upload", title: tr("画像・動画のアップロード"), icon: "image", color: "#e85d75", hint: tr("写真・動画を置くサーバー（Blossom）"), group: "relay" },
  { id: "perf", title: tr("重さの記録"), icon: "sliders", color: "#6b7280", hint: tr("重いと感じたときに送る記録"), group: "other" },
  { id: "about", title: tr("アプリの情報"), icon: "article", color: "#8e8e93", hint: tr("版・動いている環境・利用規約"), group: "other" },
];

/** 一覧のいちばん上に並べる、よく使うまとまり（大きな四角で押しやすく） */
/** en：英語の画面で四角に出す短い名前（四角が狭く、訳のままでは切れるもの） */
export const QUICK: { id: string; label: string; en?: string }[] = [
  { id: "look", label: tr("見た目"), en: "Look" },
  { id: "alerts", label: tr("通知"), en: "Alerts" },
  { id: "mute", label: tr("ミュート") },
  { id: "relays", label: tr("リレー") },
];
