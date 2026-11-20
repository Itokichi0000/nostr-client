// 英語の辞書：遊び機能（設定 →「遊び機能」・演出レイヤー・表示モード・端末内の記録）。
// 機能の名前と説明（lib/play/features.ts）は t(変数) で引くので、確かめるスクリプトには見えない。機能を足したら、ここに手で足す
import type { Dict } from "../index";
import { plural } from "../plural";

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

  // ── 便利な機能（フェーズ 1。機能の名前と説明）
  "自分へのメモ": "Notes to self",
  "DM の一覧のいちばん上に、自分だけが読めるメモの置き場を出します": "Adds a private place for notes at the top of your DM list",
  "リマインダーを端末の通知でも": "Device notifications for reminders",
  "「あとで知らせる」を、アプリを閉じていても端末の通知で知らせます": "“Remind me later” also notifies you on this device, even when the app is closed",
  "聴いている曲": "Now playing",
  "空の合図に、いま聴いている曲を出せます（ほかの人の曲も出ます）": "Share the song you're listening to as a status (and see other people's)",
  "薪をくべる": "Feed the fire",
  "ブックマークすると、焚き火に薪をくべる小さな火が上がります": "A small flame rises when you bookmark a post",

  // ── ブックマークのフォルダ（機能の名前・説明・メニュー・画面）
  "ブックマークのフォルダ": "Bookmark folders",
  "ブックマークをフォルダに分けて取っておけます（フォルダの中身は公開のリストです）": "Sort bookmarks into folders (folder contents are public lists)",
  "{name}（{n} 件）": (v) => `${v.name} (${plural(v.n, "item", "items")})`,
  "削除の依頼を送ります。リレーによっては残ることがあります。中の投稿そのものは消えません。": "A deletion request will be sent. Some relays may keep it. The posts inside are not deleted.",
  "フォルダを消しました": "Folder deleted",
  "フォルダ「{name}」を消す": "Delete folder “{name}”",
  "このフォルダは空です": "This folder is empty",
  "投稿の「⋯」→「そのほか…」→「フォルダに入れる…」で入れられます": "Add posts from a post's ⋯ → More… → Add to folder…",
  "「{name}」を作って入れました": "Created “{name}” and added the post",
  "フォルダの名前と中身は、だれでも見られるリストとして公開されます。": "Folder names and contents are published as lists anyone can see.",
  "新しいフォルダの名前": "New folder name",
  "作って入れる": "Create & add",
  "フォルダに入れる": "Add to folder",
  "フォルダに入れる…": "Add to folder…",
  "「{name}」から外す": "Remove from “{name}”",
  "「{name}」に入れる": "Add to “{name}”",
  "「{name}」から外しました": "Removed from “{name}”",
  "「{name}」に入れました": "Added to “{name}”",
  "フォルダ": "Folder",
  "フォルダが見つかりません。少し待ってからもう一度お試しください": "Folder not found. Please wait a moment and try again",
  "フォルダの名前を入れてください": "Enter a folder name",
  "フォルダは {n} 個までです": "You can have up to {n} folders",
  "投稿を読み取れませんでした": "Couldn't read the post",
  "1 つのフォルダに入れられるのは {n} 件までです": "A folder can hold up to {n} posts",

  // ── ショート動画（機能の名前・説明・メニュー・画面）
  "ショート動画": "Short videos",
  "縦の短い動画を、縦にはらって続けて見る画面（フォローの人・みんな。メニューに出ます）": "Swipe through short vertical videos, from people you follow or everyone (shows in the menu)",
  "ショート": "Shorts",
  "縦にはらって見る": "Swipe to watch",
  "フォローの人の縦の短い動画を、続けて見る": "Watch vertical short videos from people you follow",
  "いいね {n}件": (v) => plural(v.n, "like", "likes"),
  "いいね {n}件、いいね済み": (v) => `${plural(v.n, "like", "likes")}, liked`,
  "しばらくしてから、もう一度開いてください": "Try opening it again in a little while",
  "みんなの動画を見る": "See videos from everyone",
  "フォローの人の動画": "Videos from people you follow",
  "みんなの動画": "Videos from everyone",
  "ショート動画はオフになっています": "Short videos are turned off",
  "設定 →「遊び機能」でオンにすると、ここで見られます": "Turn it on in Settings → Fun features to watch here",
  "縦の短い動画がまだありません": "No short videos yet",
  "フォローしている人が縦の短い動画（NIP-71）を上げると、ここに並びます": "Vertical short videos (NIP-71) from people you follow will show up here",
  "ショート動画。縦にはらうと次の動画": "Short videos. Swipe up for the next one",
  "ショート動画を閉じる": "Close short videos",
  "動画を続ける": "Resume video",
  "動画を止める": "Pause video",

  // ── 自分へのメモ・聴いている曲・リマインダー
  "自分へのメモを開く": "Open notes to self",
  "自分だけが読める、メモとリンクの置き場（暗号化）": "A private, encrypted place for your notes and links",
  "聴いている曲：{title}": "Now playing: {title}",
  "聴いている曲を上げました：{title}": "Now playing: {title}",
  "🎧 聴いている曲（{n} 分で消えます）": "🎧 Now playing (clears after {n} min)",
  "曲名 – アーティスト": "Song – Artist",
  "聴いている曲の名前": "Song title",
  "曲のリンク（https://…。なくてもよい）": "Link to the song (https://…, optional)",
  "曲のリンク": "Song link",
  "聴いている曲を上げる": "Share now playing",
  "リンクは https:// で始まるものだけです": "Links must start with https://",
  "曲を下ろす：{title}": "Clear song: {title}",
  "曲を下ろしました": "Song cleared",
  "リマインダー": "Reminder",
  "あとで知らせる、と決めた投稿です": "A post you asked to be reminded about",


  "遊び場": "Playground",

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
