// 英語の辞書：遊び機能「タイムラインの景色・投稿」の 2（scene2：去年の今日・風の便り・ラジオモード・壁紙・起動音・季節フレーム・
// 消える投稿の煙・狼煙ボタン）。機能の名前と説明（lib/play/features.ts）・メニュー（lib/play/screens.ts）・模様や音や合図の名前
// （components/scene2/）は t(変数) で引くので、ここに手で足している
import type { Dict } from "../index";
import { plural } from "../plural";

const playScene2: Dict = {
  // ── 機能の名前と説明（lib/play/features.ts）
  "去年の今日": "On this day",
  "1 年前・2 年前…の今日に自分が書いた投稿を、ホームの上の小さなカードで知らせます（1 日 1 回）": "Shows a small card at the top of Home with what you posted on this day 1, 2… years ago (once a day)",
  "風の便り": "Wind mail",
  "フォローしていない人の投稿を、ホームのタイムラインにときどき 1 件まぜます（ミュート・安全の設定に従います）": "Now and then mixes one post from someone you don't follow into your home timeline (respects mutes and safety settings)",
  "ラジオモード": "Radio mode",
  "タイムラインの投稿を、ブラウザの読み上げで順に読む画面（メニューの「遊び場」に出ます）": "A screen that reads timeline posts aloud with your browser's text-to-speech (in the menu's Playground)",
  "壁紙": "Wallpaper",
  "ホームのタイムラインの地に、選んだ模様をうすく敷きます": "Lays a faint pattern of your choice behind the home timeline",
  "起動音": "Startup sound",
  "アプリを開いたときに、短い音を鳴らします（効果音がオンのとき）": "Plays a short sound when you open the app (when sound effects are on)",
  "季節フレーム": "Season frame",
  "アイコンのまわりに、季節の小さな飾り（春の花・夏の波・秋の葉・冬の雪）を付けます": "Adds small seasonal decorations around avatars (spring flowers, summer waves, autumn leaves, winter snow)",
  "消える投稿の煙": "Vanishing smoke",
  "期限つきの投稿が、見ているあいだに消えるとき、煙になって消えます": "When a post with an expiry disappears while you're looking, it goes up in smoke",
  "狼煙ボタン": "Beacon button",
  "「今ひま」「いるよ」などの空の合図を、ホームの見出しのボタンからすぐ上げられます": "Raise a quick status like \"Free now\" or \"Around\" from a button in the home header",

  // ── メニュー（lib/play/screens.ts）
  "ラジオ": "Radio",
  "読み上げで聴く": "Listen aloud",
  "タイムラインの投稿を、読み上げで順に聴く": "Listen to timeline posts read aloud, one after another",

  // ── 去年の今日（components/scene2/OnThisDayCard.tsx・app/on-this-day.tsx）
  "{n} 年前の今日": (v) => `${plural(v.n, "year", "years")} ago today`,
  "ほか {n} 件": (v) => `+${v.n} more`,
  "{title}の投稿を見る（{n} 件）": (v) => `See posts from ${v.title} (${v.n})`,
  "去年の今日を閉じる": "Close On this day",
  "{title}（{n} 年ぶん）": (v) => `${v.title} (${plural(v.n, "year", "years")})`,
  "去年の今日はオフになっています": "On this day is turned off",
  "ログインすると、昔の今日の投稿が見られます": "Log in to see what you posted on this day in past years",
  "この日の昔の投稿はありません": "No posts from this day in past years",
  "1 年前・2 年前…の今日に書いた投稿があると、ここに並びます": "Posts you wrote on this day 1, 2… years ago will show up here",

  // ── 風の便り（components/scene2/WindMail.tsx）
  "風の便り：フォローしていない人の投稿": "Wind mail: a post from someone you don't follow",

  // ── ラジオモード（app/radio.tsx）
  "{name}さん。{text}": (v) => `${v.name}. ${v.text}`,
  "このブラウザは読み上げに対応していません": "This browser doesn't support text-to-speech",
  "ラジオモードはオフになっています": "Radio mode is turned off",
  "設定 →「遊び機能」でオンにすると、ここで聴けます（パソコン・ブラウザだけ）": "Turn it on in Settings → Play to listen here (computers and browsers only)",
  "ホームの「フォロー」に読み込んだ投稿を、新しい順に読み上げます。URL とリンクは読みません。": "Reads the posts loaded in Home's Following feed aloud, newest first. URLs and links are skipped.",
  "止める": "Stop",
  "次": "Next",
  "再生": "Play",
  "{n} / {total} を読んでいます": (v) => `Reading ${v.n} of ${v.total}`,
  "読める投稿がまだありません。ホームの「フォロー」を開くと、ここで聴けます": "Nothing to read yet. Open Home's Following feed and you can listen here",
  "{n} 件の投稿を読めます": (v) => `${plural(v.n, "post", "posts")} ready to read`,

  // ── 壁紙・起動音・季節フレームの設定（components/settings/play/scene2.tsx）
  "模様": "Pattern",
  "ドット": "Dots",
  "方眼": "Grid",
  "しま": "Stripes",
  "チャイム": "Chime",
  "のろし": "Smoke signal",
  "鐘": "Bell",
  "付ける人": "Who gets it",
  "自分だけ": "Only me",

  // ── 狼煙ボタン（components/scene2/Beacon.tsx）
  "🔥 今ひま": "🔥 Free now",
  "👋 いるよ": "👋 Around",
  "💬 話そう": "💬 Let's talk",
  "🎲 だれか遊ぼう": "🎲 Anyone up for fun?",
  "{n} 時間で消えます": (v) => `Disappears in ${plural(v.n, "hour", "hours")}`,
  "狼煙を上げました：{text}": (v) => `Beacon raised: ${v.text}`,
  "狼煙を上げる": "Raise a beacon",
  "狼煙ボタン（いまの合図：{text}）": (v) => `Beacon button (current status: ${v.text})`,
  "狼煙ボタン：合図をすぐ上げる": "Beacon button: raise a status now",

  // ── ハイライト（components/profile/play/storyHighlights.tsx・components/story/HighlightButton.tsx・nostr/storyHighlights.ts）
  "Kemuri の記録から選んだ写真を、消えない写真の投稿として上げ直し、プロフィールに並べます": "Re-posts photos you pick from your Kemuri archive as lasting picture posts and lines them up on your profile",
  "Kemuri のハイライト": "Kemuri highlights",
  "ハイライトから外す": "Remove from highlights",
  "ハイライトから外しますか？": "Remove from highlights?",
  "プロフィールの並びから外します（写真の投稿は残ります）": "It will be removed from your profile's highlights (the picture post stays)",
  "ハイライトから外しました": "Removed from highlights",
  "Kemuri の記録から、写真の Kemuri をハイライトに入れると、ここにずっと並びます（記録を開く）": "Add photo Kemuri from your archive to highlights and they'll stay here (open the archive)",
  "ハイライト（{n} 件）": (v) => `Highlights (${v.n})`,
  "ハイライトに入れました。プロフィールに並びます": "Added to highlights. It's now on your profile",
  "ハイライトに入れますか？": "Add to highlights?",
  "この写真を、消えない写真の投稿として上げ直し、プロフィールに並べます。ほかのアプリでは、ふつうの写真の投稿に見えます。": "This photo will be re-posted as a lasting picture post and shown on your profile. Other apps will see it as a regular picture post.",
  "入れる": "Add",
  "ハイライトに入れました": "Added to highlights",
  "入れています…": "Adding…",
  "ハイライトに入れる": "Add to highlights",
  "ハイライトの並びを読み込めませんでした。少しあとでもう一度": "Couldn't load your highlights. Please try again in a moment",
  "写真のある、みんなに上げた Kemuri だけをハイライトにできます": "Only photo Kemuri shared with everyone can be highlighted",
  "この Kemuri はもうハイライトに入れました": "This Kemuri is already in your highlights",
};


export default playScene2;
