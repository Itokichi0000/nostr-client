// 英語の辞書：はじめての人のための直し（はじめのフォロー・ログインの 2 択・鍵の控えの知らせ・かんたんモードなど）
import type { Dict } from "../index";
import { plural } from "../plural";

const beginner: Dict = {
  // ── はじめのフォロー（ホーム）
  "まずはこの人たちをフォローしてみませんか": "Start by following a few people",
  "世界のリレーで最近よく投稿している人です。外したい人は押して外せます。": "People posting a lot on global relays lately. Tap anyone to leave them out.",
  "日本語のリレーで最近よく投稿している人です。外したい人は押して外せます。": "People posting a lot on Japanese relays lately. Tap anyone to leave them out.",
  "いまは見つかりませんでした。「人を探す」から探せます": "No one found right now. Try Find people.",
  "{n} 人をフォローする": (v) => `Follow ${plural(v.n, "person", "people")}`,
  "{n} 人をフォローしました": (v) => `Followed ${plural(v.n, "person", "people")}`,
  "フォローする人を選んでください": "Pick people to follow",
  // ── ログインの 2 択
  "Nostr のアカウントでログイン": "Log in with a Nostr account",
  "ほかの Nostr のアプリで使っているアカウントがあれば、こちらから": "If you already use Nostr in another app, start here",
  // ── 自己紹介・鍵の控え
  "あとで控える（控えるまでマイページに印を出します）": "Back up later (a reminder stays on My page until you do)",
  "はじめまして！Nostr をはじめました。よろしくお願いします。\n\n#はじめまして #introductions": "Hi! I just joined Nostr. Nice to meet you all.\n\n#introductions #hello",
  "自己紹介を投稿する": "Post an introduction",
  "自己紹介のカードを閉じる": "Close the introduction card",
  "自己紹介をしてみよう": "Introduce yourself",
  "#はじめまして を付けて投稿すると、新しく来た人を探している人に見つけてもらえます": "Posts tagged #introductions are easy to find for people welcoming newcomers",
  "鍵をまだ控えていません。控える": "Your key isn't backed up yet. Back it up",
  "鍵をまだ控えていません": "Your key isn't backed up yet",
  "この端末をなくすと、二度とログインできなくなります。「秘密鍵を控える」から控えてください": "If you lose this device, you can never log in again. Back it up from \"Back up private key\"",
  "かんたん表示": "Simple mode",
  "自動では、フォローが 10 人になるまでメニューの機能をしぼり、見出しの表示をすっきりさせます。": "In Auto, the menu shows only the basics and the header stays simple until you follow 10 people.",
  "自動": "Auto",
  "いつも": "Always",
  "すべての機能を出す": "Show all features",
  "すべて出す": "Show all",
  "はじめのうちは、よく使う機能だけを並べています（フォローが 10 人になると全部出ます）": "While you're getting started, only the most-used features are shown (all appear once you follow 10 people)",
  "Zap ってなに？": "What's a Zap?",
  "Zap は、ビットコインの小さな投げ銭です。sats（サッツ）は 1 億分の 1 ビットコインで、21 sats はだいたい数円です": "A zap is a small bitcoin tip. A sat is one hundred-millionth of a bitcoin; 21 sats is just a few cents",
  "送るには、ライトニングに対応したウォレットのアプリ（Wallet of Satoshi・Alby・Phoenix など）が要ります。下の「Zap する」を押すと請求書ができるので、そのアプリで払えます。設定 → ウォレットでつなぐと、押すだけで送れます": "To send one you need a Lightning wallet app (Wallet of Satoshi, Alby, Phoenix, etc.). Tap “Zap” below to get an invoice you can pay with that app, or connect it under Settings → Wallet to zap with one tap",
  "送ったお金は戻せません。金額を確かめてから送ってください": "Sent zaps can't be undone. Check the amount before sending",
};

export default beginner;
