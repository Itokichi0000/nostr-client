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
};

export default beginner;
