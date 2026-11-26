// 英語の辞書：今ひま・オンライン（DM の一覧の札と緑の点・設定の「オンライン・今ひま」）
import type { Dict } from "../index";

const presence: Dict = {
  // ── DM の一覧
  "今ひま": "Free",
  "（オンライン）": " (online)",
  "今ひまを出す": "Say you're free to chat",
  // ── 今ひまのメニュー
  "30 分": "30 min",
  "3 時間": "3 hours",
  "今日いっぱい": "Rest of today",
  "今ひまのひとこと": "Note for your free-to-chat status",
  "出す": "Post",
  "今ひまを下ろす": "Clear free-to-chat",
  "オンラインを出す": "Show that you're online",
  // ── 設定
  "オンライン・今ひま": "Online and free to chat",
  "だれでも読める公開の合図です。「今ひま」はホームの狼煙ボタンから出せます。": "It's a public status anyone can read. Set \"free to chat\" from the signal-fire button on Home.",
  "オンにすると、アプリを開いているあいだ、あなたをフォローしている人の DM の一覧で、あなたのアイコンに緑の点が付きます。閉じると 10 分ほどで消えます。出すのは秘密鍵をこの端末に保存したログインのときだけです（署名アプリ・ブラウザ拡張では 5 分ごとに確認が出るため）。":
    "When on, people who follow you see a green dot on your icon in their DM list while the app is open. It disappears about 10 minutes after you close it. It only works when your private key is saved on this device (a signer app or browser extension would ask you every 5 minutes).",
  "アプリを開いているあいだ、緑の点で知らせます": "Shows a green dot while the app is open",
};

export default presence;
