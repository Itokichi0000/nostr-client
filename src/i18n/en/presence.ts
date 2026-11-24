// 英語の辞書：今ひま・オンライン（DM の上の列 components/dm/PresenceBar.tsx・chatSheet.tsx・設定の「オンライン・今ひま」）
import type { Dict } from "../index";

const presence: Dict = {
  // ── DM の上の列
  "今ひま": "Free",
  "{name} は今ひま：{text}。押すと DM を開きます": "{name} is free to chat: {text}. Tap to open a DM",
  "（オンライン）": " (online)",
  "{name} はオンライン。押すと DM を開きます": "{name} is online. Tap to open a DM",
  "今ひまを出しています：{text}。押すと変える・下ろす": "You're free to chat: {text}. Tap to change or clear",
  "今ひまを出す": "Say you're free to chat",
  "この内容で今ひまを出す": "Post free-to-chat",
  "今ひま？": "Free?",
  "今ひま中": "Free now",
  "今ひま・オンラインの人": "People free to chat or online",
  "今ひま・オンラインの人がいると、ここに並びます": "People who are free to chat or online show up here",
  // ── 今ひまのメニュー
  "30 分": "30 min",
  "3 時間": "3 hours",
  "今日いっぱい": "Rest of today",
  "💬 話しかけて OK": "💬 Free to chat",
  "今ひまを出しました（{d}）": "You're free to chat ({d})",
  "あなたをフォローしている人の DM の上に、あなたの顔が「話しかけて」と並びます。決めた時間がたつと消えます。だれでも読める公開の合図です。":
    "Your face shows up at the top of DMs for people who follow you, saying you're free to chat. It disappears after the time you pick. It's a public status anyone can read.",
  "今ひまの長さ：{d}": "How long: {d}",
  "ひとこと（なくてもよい。例：だれか雑談しよ）": "A short note (optional, e.g. anyone up for a chat?)",
  "今ひまのひとこと": "Note for your free-to-chat status",
  "出す": "Post",
  "今ひま：{text}": "Free to chat: {text}",
  "今ひまを下ろす": "Clear free-to-chat",
  "今ひまを下ろしました": "Cleared free-to-chat",
  "オンラインを出すのをやめる": "Stop showing that you're online",
  "オンラインを出す": "Show that you're online",
  "アプリを閉じると、10 分ほどでオフラインになります": "When you close the app, you go offline in about 10 minutes",
  "アプリを開いているあいだ、あなたをフォローしている人の DM の上に緑の点で出ます（だれでも読める公開の合図）":
    "While the app is open, you show up with a green dot at the top of DMs for people who follow you (a public status anyone can read)",
  "秘密鍵をこの端末に保存したログインのときだけ使えます（署名アプリでは 5 分ごとに確認が出るため）":
    "Only works when your private key is saved on this device (a signer app would ask you every 5 minutes)",
  // ── 設定
  "オンライン・今ひま": "Online and free to chat",
  "だれでも読める公開の合図です。「今ひま」は DM の上の列の自分の顔から出せます。": "It's a public status anyone can read. Set \"free to chat\" from your own face at the top of DMs.",
  "オンにすると、アプリを開いているあいだ、あなたをフォローしている人の DM の上にあなたの顔が緑の点つきで並びます。閉じると 10 分ほどで消えます。出すのは秘密鍵をこの端末に保存したログインのときだけです（署名アプリ・ブラウザ拡張では 5 分ごとに確認が出るため）。":
    "When on, your face shows up with a green dot at the top of DMs for people who follow you while the app is open. It disappears about 10 minutes after you close it. It only works when your private key is saved on this device (a signer app or browser extension would ask you every 5 minutes).",
  "アプリを開いているあいだ、緑の点で知らせます": "Shows a green dot while the app is open",
};

export default presence;
