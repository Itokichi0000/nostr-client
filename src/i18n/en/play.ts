// 英語の辞書：遊び機能（設定 →「遊び機能」・演出レイヤー・表示モード・端末内の記録）。
// 機能の名前と説明（lib/play/features.ts）は t(変数) で引くので、確かめるスクリプトには見えない。機能を足したら、ここに手で足す
import type { Dict } from "../index";

const play: Dict = {
  // ── 設定の一覧
  "遊び機能": "Fun features",
  "演出・遊びの機能をひとつずつオン・オフ": "Turn effects and fun features on or off one by one",
  "演出オフ": "Effects off",

  // ── まとめて
  "まとめて": "All at once",
  "演出を出す": "Show effects",
  "オフにすると、花火・粒などの演出を全部止めます": "Turning this off stops all effects such as fireworks and particles",
  "演出の音も、ここに従います": "Effect sounds follow this too",
  "端末の「視差効果を減らす」がオンのときも、演出は出しません。": "Effects are also hidden when Reduce Motion is on in your device settings.",
  "{desc}（{host} に接続します）": "{desc} (connects to {host})",

  // ── まとまりの名前（lib/play/features.ts の PLAY_GROUPS）
  "便利な機能": "Handy features",
  "描く": "Drawing",
  "投稿を作る": "Composing",
  "反応と通知": "Reactions & alerts",
  "タイムラインの景色": "Timeline scenery",
  "集める・育てる": "Collect & grow",
  "みんなで遊ぶ": "Play together",

  // ── 機能の説明（lib/play/features.ts の PLAY_FEATURES）
  "1 分ごとにブロック高を確かめます": "Checks the block height every minute",

  // ── 演出をためす
  "演出をためす": "Try the effects",
  "演出をためす：{name}": "Try effect: {name}",
  "押したところから出ます。これから足す遊び機能が、この演出を使います。": "Effects start from where you tap. Upcoming fun features will use them.",
  "煙": "Smoke",
  "火": "Fire",
  "紙吹雪": "Confetti",
  "絵文字の雨": "Emoji rain",
  "コイン": "Coins",

  // ── この端末の記録（lib/localStats.ts）
  "この端末の記録": "Stats on this device",
  "この端末の Noroshi で数えたものだけです。端末の中にだけ置き、リレーには出しません。": "Only what Noroshi counted on this device. Kept on the device and never sent to relays.",
  "今日の投稿": "Posts today",
  "今日もらった反応": "Reactions received today",
  "今日もらった Zap": "Zaps received today",
  "連続投稿": "Posting streak",
  "記録を消す": "Clear stats",
  "この端末の記録を消しますか？": "Clear the stats on this device?",
  "投稿数・もらった反応・連続投稿日数を、今日から数え直します。投稿そのものは消えません。": "Post counts, reactions received and your streak will restart from today. Your posts are not deleted.",

  // ── 表示モード（components/modes）
  "表示モード": "View mode",
  "表示モード：{name}": "View mode: {name}",
};

export default play;
