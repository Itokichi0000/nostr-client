// 英語の辞書：遊び機能「表示モード」（modes1：Instagram・Hacker News・2 ちゃんねる・LINE・パソコン通信・ターミナル・RPG・朝刊）。
// 機能の名前と説明（lib/play/features.ts）・モードの名前（components/modes/*/index.tsx の registerViewMode）は t(変数) で引くので、ここに手で足している
import type { Dict } from "../index";

const playModes1: Dict = {
  // ── 機能の名前と説明（lib/play/features.ts）・モードの札の名前
  "Instagram モード": "Instagram mode",
  "写真のある投稿だけを、3 列のタイルで並べます": "Shows only posts with photos, as a 3-column grid",
  "Hacker News モード": "Hacker News mode",
  "投稿を 1 行ずつ、反応と Zap の点と新しさの順に並べます": "One line per post, ranked by points from reactions and zaps, and by freshness",
  "2 ちゃんねるモード": "2channel mode",
  "番号・名前・日付・日替わりの ID を付けて、掲示板のように並べます": "Shows posts like a message board, with numbers, names, dates and a daily ID",
  "LINE モード": "LINE mode",
  "投稿を吹き出しで並べます（自分の投稿は右）。返信は返信先を上に小さく": "Shows posts as chat bubbles (yours on the right). Replies quote what they reply to",
  "パソコン通信モード": "BBS mode",
  "黒い地に緑の文字だけで、番号つきの書き込みとして並べます": "Green text on black, as numbered bulletin-board messages",
  "ターミナルモード": "Terminal mode",
  "流れる行と、post・like・open のコマンドで読み書きします（Zap はできません）": "A scrolling feed with post, like and open commands (no zaps)",
  "RPG モード": "RPG mode",
  "メッセージウィンドウで 1 件ずつ読みます。押すと次へ": "Read one post at a time in a message window. Tap for the next",
  "朝刊モード": "Morning paper mode",
  "きのう（日本時間）の投稿を紙面に。反応のいちばん多い投稿が一面です": "Yesterday's posts (Japan time) as a newspaper. The most-reacted post makes the front page",

  // ── 共通（components/modes/modeFeed.tsx）
  "［閲覧注意：押すと開きます］": "[Content warning: tap to open]",

  // ── Hacker News
  "（写真・リンクだけの投稿）": "(Photo or link only)",
  "{rank}. {title}（{points} 点・{name}）": "{rank}. {title} ({points} points, {name})",
  " （続き）": " (more)",
  "{points} 点 · {name} · {time} · 返信 {replies}": "{points} points by {name} · {time} · {replies} replies",

  // ── 2 ちゃんねる
  "{no} 番：{name}。押すと投稿へ": "No. {no}: {name}. Tap to open the post",
  "名無しさん（{name}）": "Anonymous ({name})",

  // ── LINE
  "{name}：{time}。押すと投稿へ": "{name}, {time}. Tap to open the post",

  // ── パソコン通信
  "{no}：{name}。押すと投稿へ": "{no}: {name}. Tap to open the post",
  "文字の色：": "Text color:",
  "文字の色：{name}": "Text color: {name}",
  "緑": "Green",
  "琥珀": "Amber",
  "新しい書き込みから表示します。番号を押すと読めます": "Newest messages first. Tap a message to read it",
  "書き込みはありません": "No messages",
  "接続中...": "Connecting...",

  // ── ターミナル
  "[{no}] {name}。押すと投稿へ": "[{no}] {name}. Tap to open the post",
  "help でコマンドの一覧": "Type help for a list of commands",
  "post <本文>   投稿する（送る前に確かめます）": "post <text>   post (asks before sending)",
  "like <番号>   いいね（もう一度で取り消し）": "like <n>      like (again to undo)",
  "open <番号>   投稿を開く": "open <n>      open the post",
  "clear         出力を消す": "clear         clear the output",
  "Zap はここではできません（投稿を開いて ⚡ から）": "Zaps aren't available here (open the post and use ⚡)",
  "[{no}] は見つかりません": "[{no}] not found",
  "[{no}] にリアクションしました": "Reacted to [{no}]",
  "秘密鍵が入っていたので送りませんでした": "Not sent: it contained a secret key",
  "この文で投稿しますか？": "Post this?",
  "投稿する": "Post",
  "投稿しました": "Posted",
  "やめました": "Cancelled",
  "投稿できませんでした": "Couldn't post",
  "使い方：{usage}": "Usage: {usage}",
  "{name}: コマンドが見つかりません（help で一覧）": "{name}: command not found (type help)",
  "コマンド": "Command",

  // ── RPG
  "一覧に戻る": "Back to the list",
  "{name}の ひとこと。押すと次へ": "{name} says. Tap for the next",
  "{name}の　ひとこと！": "{name} says:",
  "ひとつ前へ": "Previous",
  "◀ もどる": "◀ Back",
  "しらべる（投稿を開く）": "Look (open the post)",

  // ── 朝刊
  "{name} 記": "By {name}",
  "（写真の投稿）": "(Photo post)",
  "{head}（{points} 点）。押すと投稿へ": "{head} ({points} points). Tap to open the post",
  "のろし新聞": "The Noroshi Times",
  "朝刊　{date}の投稿から": "Morning edition · posts from {date}",
  "きのうの投稿を集めています": "Gathering yesterday's posts",
  "きのうの投稿がありませんでした": "No posts from yesterday",
  "フォローの人がきのう投稿すると、ここに紙面ができます": "When people you follow post, yesterday's paper appears here",
};

export default playModes1;
