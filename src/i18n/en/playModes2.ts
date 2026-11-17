// 英語の辞書：遊び機能「表示モード」（modes2：mixi・Discord・回覧板・草・早送り・星空・水槽・デスクトップ・文通）。
// 機能の名前と説明（lib/play/features.ts）・モードの名前（components/modes/*/index.tsx の registerViewMode）は t(変数) で引くので、ここに手で足している
import { plural, type Dict } from "../index";

const playModes2: Dict = {
  // ── 機能の名前と説明（lib/play/features.ts）・モードの札の名前
  "mixi モード": "mixi mode",
  "左にマイミク（相互フォローの人）、本文は日記のような一覧で並べます": "Mutual follows on the left, and posts listed like diary entries",
  "Discord モード": "Discord mode",
  "フォローしているタグをチャンネルにして、選んだタグの投稿を会話の形で読みます": "Your followed hashtags become channels; read a channel's posts as a chat",
  "回覧板モード": "Circular mode",
  "人のリストを選び、その人たちの投稿を回覧板の紙に。リアクションはハンコの絵で": "Pick a people list and read their posts as a neighborhood circular, with reactions as seals",
  "草モード": "Grass mode",
  "日ごとの投稿の数を、GitHub の草のようなマス目に。日を押すとその日の投稿": "Posts per day as a GitHub-style contribution grid. Tap a day to see its posts",
  "早送りモード": "Fast-forward mode",
  "きょう 1 日分の投稿を、時刻の順に 1 分で流します（再生・止める・速さ）": "Plays today's posts in time order in one minute (play, pause, speed)",
  "星空モード": "Starry sky mode",
  "投稿した人を星に。反応の多い人ほど明るく、新しく投稿すると 1 回瞬きます": "People become stars: brighter with more reactions, and they twinkle once when they post",
  "水槽モード": "Aquarium mode",
  "投稿を泳ぐ魚に（書いた人ごとの色）。押すと泡が出て、投稿が開きます": "Posts become swimming fish (colored by author). Tap one to blow bubbles and open it",
  "デスクトップモード": "Desktop mode",
  "人ごとのウィンドウに、その人の最新の投稿を。パソコンではドラッグで動かせます": "A window per person with their latest posts. Drag windows around on a computer",
  "文通モード": "Pen pal mode",
  "投稿を、書かれてから決めた時間（初めは 3 時間）たってから手紙として届けます": "Posts arrive as letters only after a set delay (3 hours at first)",

  // ── 共通
  このフィード: "This feed",
  さかのぼる: "Load older",

  // ── mixi
  "マイミク（{n}人）": (v) => `Mutuals (${v.n})`,
  "マイミク：{name}": (v) => `Mutual: ${v.name}`,
  マイミクを探しています: "Looking for mutuals",
  相互フォローの人がまだいません: "No mutual follows yet",
  最新の日記: "Latest diaries",
  日記がありません: "No diaries",
  "（写真の日記）": "(Photo diary)",
  "{name} の日記": (v) => `${v.name}'s diary`,
  "{name} の日記（記事）": (v) => `${v.name}'s diary (article)`,
  "{title}（{name}・コメント {n}）。押すと日記へ": (v) => `${v.title} (${v.name}, ${v.n} ${plural(v.n, "comment", "comments")}). Tap to open`,

  // ── Discord
  テキストチャンネル: "Text channels",
  "チャンネル：{name}": (v) => `Channel: ${v.name}`,
  チャンネルの一覧: "Channel list",
  チャンネルの一覧を閉じる: "Close the channel list",
  "ハッシュタグをフォローすると、ここにチャンネルが並びます（タグの画面の「フォロー」）": "Follow hashtags to list them here as channels (Follow on a tag's page)",
  このチャンネルにはまだ投稿がありません: "No posts in this channel yet",

  // ── 回覧板
  回覧板: "Circular",
  回すリスト: "List to circulate",
  "回すリスト：{name}": (v) => `List to circulate: ${v.name}`,
  名前のないリスト: "Untitled list",
  "{name}（{n} 人）": (v) => `${v.name} (${v.n} ${plural(v.n, "person", "people")})`,
  "読んだらハンコを。押すと投稿が開き、そこでリアクションできます": "Seal it once you've read it: tap a post to open it and react there",
  確認印: "Seals",
  "{name} のハンコ": (v) => `${v.name}'s seal`,
  "{name} の回覧（ハンコ {n}）。押すと投稿へ": (v) => `${v.name}'s note (${v.n} ${plural(v.n, "seal", "seals")}). Tap to open`,
  まだだれも押していません: "No seals yet",
  まだ回ってきた投稿がありません: "Nothing has come around yet",
  人のリストがありません: "No people lists",
  "リストを作ると、その人たちの投稿が回覧板で回ってきます": "Make a list and its people's posts will come around on the circular",
  リストを作る: "Make a list",
  このリストにはまだだれもいません: "No one is in this list yet",

  // ── 草
  数える投稿: "Posts to count",
  "数える投稿：{name}": (v) => `Posts to count: ${v.name}`,
  "自分の草（{n} 投稿）": (v) => `My grass (${v.n} ${plural(v.n, "post", "posts")})`,
  "このフィードの草（{n} 投稿）": (v) => `This feed's grass (${v.n} ${plural(v.n, "post", "posts")})`,
  "{date}：{n} 投稿": (v) => `${v.date}: ${v.n} ${plural(v.n, "post", "posts")}`,
  "このフィードの手元にある投稿だけを数えます（下の「さかのぼる」で古い分も）": "Counts only the posts loaded in this feed (use Load older below for more)",
  "{date} の投稿": (v) => `Posts on ${v.date}`,
  "マス目の日を押すと、その日の投稿が出ます": "Tap a day in the grid to see its posts",
  この日の投稿はありません: "No posts on this day",

  // ── 早送り
  "きょうの 0:00 からいままでの {n} 件を、{s} 秒で流します": (v) => `Plays today's ${v.n} ${plural(v.n, "post", "posts")} since 0:00 in ${v.s} seconds`,
  再生: "Play",
  止める: "Pause",
  最初から: "Restart",
  速さ: "Speed",
  "速さ：{n} 倍": (v) => `Speed: ${v.n}×`,
  きょうの投稿を集めています: "Gathering today's posts",
  きょうの投稿はまだありません: "No posts today yet",
  "「再生」を押すと、きょうの投稿が時刻の順に流れます": "Press Play to stream today's posts in time order",
  まだだれも投稿していない時刻です: "No one had posted yet at this time",
  いままでの投稿を流し終えました: "Finished playing today's posts",

  // ── 星空
  "{name} の星。押すと最新の投稿へ": (v) => `${v.name}'s star. Tap for their latest post`,
  "フォローの人が投稿すると、星になります": "People you follow become stars when they post",
  "明るい星ほど、反応の多い人です": "Brighter stars got more reactions",

  // ── 水槽
  "{name} の魚：{text}。押すと投稿へ": (v) => `${v.name}'s fish: ${v.text}. Tap to open`,
  まだ魚がいません: "No fish yet",
  "フォローの人が投稿すると、魚になって泳ぎます": "Posts from people you follow swim here as fish",
  "魚を押すと、その投稿が開きます": "Tap a fish to open its post",

  // ── デスクトップ
  "{time} の投稿。押すと投稿へ": (v) => `Post at ${v.time}. Tap to open`,
  "{name} のウィンドウ": (v) => `${v.name}'s window`,
  ウィンドウがありません: "No windows",
  "フォローの人が投稿すると、人ごとのウィンドウが開きます": "A window opens for each person you follow when they post",
  前のウィンドウ: "Previous window",
  次のウィンドウ: "Next window",

  // ── 文通
  "{name} さんからの手紙が届くまで": (v) => `Delay for letters from ${v.name}`,
  "{n} 時間（いま）": (v) => `${v.n} ${plural(v.n, "hour", "hours")} (current)`,
  "{name}さんの手紙が運ばれています（あと {n} 時間）。押すと届くまでの時間を変えます": (v) =>
    `A letter from ${v.name} is on its way (${v.n} ${plural(v.n, "hour", "hours")} left). Tap to change the delay`,
  "手紙 {c} 通が運ばれています（あと {n} 時間）": (v) => `${v.c} letters on the way (${v.n} ${plural(v.n, "hour", "hours")} left)`,
  "手紙が運ばれています（あと {n} 時間）": (v) => `A letter is on the way (${v.n} ${plural(v.n, "hour", "hours")} left)`,
  "{name}さんからの手紙": (v) => `A letter from ${v.name}`,
  "{name}さんの手紙が届くまでの時間（{n} 時間）を変える": (v) => `Change the delay for ${v.name}'s letters (${v.n} ${plural(v.n, "hour", "hours")})`,
  "{name}さんからの手紙（{time} に書かれた）。押すと投稿へ": (v) => `A letter from ${v.name} (written ${v.time}). Tap to open`,
  "{time} に書かれ、{arrived} に届きました": (v) => `Written ${v.time}, arrived ${v.arrived}`,
  運ばれている手紙: "Letters on the way",
  いま運ばれている手紙はありません: "No letters on the way",
  届いた手紙: "Delivered letters",
  手紙を集めています: "Gathering letters",
  まだ届いた手紙がありません: "No letters have arrived yet",
  "投稿は、書かれてから決めた時間（初めは 3 時間）たつと届きます": "Posts arrive after a set delay from when they were written (3 hours at first)",
};

export default playModes2;
