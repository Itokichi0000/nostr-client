// 英語の辞書：遊び機能「タイムラインの景色」（scene1：ブロック高の時刻表示・新ブロックの区切り線・価格で天気が変わる・
// 時間帯で景色が変わる・半減期カウントダウン）。機能の名前と説明（lib/play/features.ts）・メニュー（lib/play/screens.ts）・
// 天気の名前（components/scene/SceneHeader.tsx）は t(変数) で引くので、ここに手で足している
import type { Dict } from "../index";
import { plural } from "../plural";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const playScene1: Dict = {
  // ── 機能の名前と説明（lib/play/features.ts）
  "ブロック高の時刻表示": "Block height timestamps",
  "投稿の時刻の代わりに、書かれたころのブロック高を出します（押すと日時）": "Shows the block height around when a post was written instead of its time (tap for the date and time)",
  "新ブロックの区切り線": "New block dividers",
  "ホームのタイムラインの、新しいブロックが見つかったところに区切りを出します": "Adds a divider to your home timeline where each new block was found",
  "価格で天気が変わる": "Price weather",
  "ホームの見出しに、ビットコインの価格の 24 時間の変わり方を天気の絵で出します": "Shows bitcoin's 24-hour price change as a weather icon in the home header",
  "時間帯で景色が変わる": "Time-of-day sky",
  "ホームの見出しの地が、朝・昼・夕方・夜の空の色にうっすら変わります": "Tints the home header with a faint morning, day, evening or night sky",
  "半減期カウントダウン": "Halving countdown",
  "次の半減期までの残りのブロック数と目安の日数（メニューの「遊び場」と、パソコンの右の列）": "Blocks left until the next halving and an estimated date (in the menu's Playground and the desktop right column)",

  // ── メニュー（lib/play/screens.ts）
  "半減期": "Halving",
  "あと何ブロック": "Blocks to go",
  "次の半減期までの残りのブロック数と、目安の日数": "Blocks left until the next halving, with an estimated date",

  // ── ブロック高の時刻表示（note/TimeStamp.tsx・scene/blockStamp.ts）
  "約 #{n}": "~#{n}",
  "{time}（ブロック {block}）": "{time} (block {block})",

  // ── 新ブロックの区切り線（scene/BlockLines.tsx）
  "ブロック #{n}": "Block #{n}",
  "ブロック #{from}〜#{to}": "Blocks #{from}–#{to}",
  "ここで新しいブロック：{label}": "New block here: {label}",

  // ── 価格で天気が変わる（scene/SceneHeader.tsx）
  "快晴": "Clear skies",
  "晴れ": "Sunny",
  "くもり": "Cloudy",
  "雨": "Rain",
  "雷雨": "Thunderstorm",
  "価格の天気：{weather}。押すと 24 時間の変わり方": "Price weather: {weather}. Tap for the 24-hour change",
  "{weather}：ビットコインの価格は、この 24 時間で {pct}": "{weather}: bitcoin's price is {pct} over the last 24 hours",

  // ── 半減期カウントダウン（scene/Halving.tsx・app/halving.tsx）
  "ブロック高を読み込んでいます…（読めないときは、何も出しません）": "Loading the block height… (nothing is shown if it can't be read)",
  "次の半減期まで、あと": "Until the next halving",
  "{n} ブロック": (v) => plural(v.n, "block", "blocks"),
  "目安：あと約 {days} 日（{y} 年 {m} 月ごろ）": (v) => `Estimate: about ${plural(v.days, "day", "days")} (around ${MONTHS[Number(v.m) - 1] ?? ""} ${v.y})`,
  "いまの区間の進みぐあい：{p}%": "Progress through the current epoch: {p}%",
  "いまの区間の {p}%（{done} / {all} ブロック）": "{p}% of the current epoch ({done} / {all} blocks)",
  "いまのブロック高": "Current block height",
  "次の半減期のブロック高": "Next halving height",
  "ブロックの報酬": "Block reward",
  "目安は 10 分に 1 ブロックで数えています": "Estimated at one block every 10 minutes",
  "目安は、10 分に 1 ブロックで数えたものです（実際は前後します）。ブロック高は mempool.space から、1 分ごとに読みます。":
    "The estimate assumes one block every 10 minutes (the real date will vary). The block height is read from mempool.space once a minute.",
  "半減期カウントダウン：くわしく": "Halving countdown: details",
  "半減期カウントダウンはオフになっています": "The halving countdown is turned off",
  "遊び機能の設定を開く": "Open fun feature settings",
};

export default playScene1;
