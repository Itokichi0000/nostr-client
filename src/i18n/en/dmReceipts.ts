// 英語の辞書：DM の既読と入力中（nostr/dm/receipts.ts・設定の「DM の既読と入力中」）
import type { Dict } from "../index";

const dmReceipts: Dict = {
  // ── 会話の画面
  "既読（相手が読みました）": "Read (they've seen it)",
  "相手が入力中です": "They're typing",
  // ── 送る中身の alt（NIP-31）
  "Noroshi の既読": "Noroshi read receipt",
  "Noroshi の入力中": "Noroshi typing indicator",
  // ── 設定
  "DM の既読と入力中": "DM read receipts & typing",
  "既読・入力中…を送る・見る（1 対 1 の DM）": "Send and see read receipts and typing (one-to-one DMs)",
  "オン": "On",
  "一部オン": "Partly on",
  "既読と入力中（1 対 1 の DM）": "Read receipts & typing (one-to-one DMs)",
  "相手も Noroshi で、オンにしているときだけ伝わります。オフにすると自分からは送らず、相手の既読・入力中も見えません（LINE と同じ考え方）。送るのは秘密鍵でログインしているときだけで、署名アプリ・ブラウザ拡張では受け取ったものを見せるだけです。":
    "This only works when the other person also uses Noroshi with it turned on. Turn it off and you won't send them, and you won't see theirs either. They're only sent when you're logged in with a private key; with a signer app or browser extension you only see the ones you receive.",
  "既読・入力中は DM と同じく暗号化して、その相手にだけ届けます（自分の控えは残しません）。既読は 3 日、入力中は 1 分でリレーから消えるよう印を付けます。グループの DM では使いません。":
    "Read receipts and typing are encrypted like DMs and delivered only to that person (no copy is kept for you). They're marked to expire from relays after 3 days (read) and 1 minute (typing). They aren't used in group DMs.",
  "既読を送る・見る": "Send and see read receipts",
  "読んだことを相手に知らせ、相手の既読も見ます": "Let them know you've read, and see when they have",
  "入力中を送る・見る": "Send and see typing",
  "打っているあいだ「入力中…」を知らせます": "Show \"typing…\" while you write",
};

export default dmReceipts;
