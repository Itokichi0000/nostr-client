// 英語の辞書：lib のまとまりの画面（鍵は t() に渡す日本語の文。src/i18n/index.ts の決まりを見る）
// lib・theme の定数の表（名前・説明）は日本語のまま持ち、出すところで t(item.label) するので、その訳もここに置く
import type { Dict } from "../index";

const trimmed = (v: string | number | undefined) => String(v ?? "").trim();

const lib: Dict = {
  // ─── 時刻・日付（lib/format.ts・invoiceExpiry.ts） ───
  "いま": "now",
  "{n}分": "{n}m",
  "{n}時間": "{n}h",
  "{n}日": "{n}d",
  "昨日": "Yesterday",
  "[引用]": "[quote]",

  // ─── 本文の参照（lib/content.ts・markdown.ts） ───
  "［記事］": "[article]",
  "［プロフィール］": "[profile]",

  // ─── 写真・ファイル（lib/upload.ts・dmMedia.ts・fileCrypto.ts・clipboardImage.ts・share.ts・safeFetch.ts） ───
  "このビルドには写真の選択が入っていません。新しいビルドに更新してください": "This build doesn't include the photo picker. Please update to a newer build.",
  "写真を読み込めませんでした（{reason}）": "Couldn't load the photo ({reason})",
  "写真を読み込めませんでした": "Couldn't load the photo",
  "どのサーバーにも置けませんでした（設定 →「画像・動画のアップロード（Blossom）」で、ほかのサーバーを選べます）。{reasons}":
    "Couldn't upload to any server (you can choose another server in Settings → \"Photo & video uploads (Blossom)\"). {reasons}",
  "大きすぎて送れません（{size}。{max} まで）": "Too large to send ({size}; max {max})",
  "読み込めませんでした（{status}）": "Couldn't load ({status})",
  "大きすぎます": "Too large",
  "{host} が時間内に受け取りませんでした": "{host} didn't respond in time",
  "{host} につながりませんでした（{reason}）": "Couldn't connect to {host} ({reason})",
  "{host} が受け取りませんでした（{detail}）": "{host} rejected the upload ({detail})",
  "{host} がファイルを書き換えました": "{host} altered the file",
  "大きいファイルです。押すと読み込みます": "Large file. Tap to load.",
  "ファイルの置き場所が正しくありません": "The file location is invalid",
  "ファイルを読み込めませんでした（{reason}）": "Couldn't load the file ({reason})",
  "鍵の形が正しくありません": "The key format is invalid",
  "復号できませんでした（ファイルが壊れているか、鍵がちがいます）": "Couldn't decrypt (the file is damaged or the key is wrong)",
  "画像を描き直せませんでした": "Couldn't convert the image",
  "このブラウザでは画像をコピーできません": "This browser can't copy images",
  "この画像はコピーできません": "This image can't be copied",
  "画像を読み込めませんでした（{status}）": "Couldn't load the image ({status})",
  "画像が大きすぎてコピーできません": "The image is too large to copy",
  "共有できないブラウザなので、コピーしました": "This browser can't share, so it was copied instead",
  "転送された URL は読みません": "Redirected URLs aren't loaded",

  // ─── 秘密鍵の見張り（lib/secretGuard.ts） ───
  "秘密鍵が入っています": "Contains a private key",
  "暗号化した秘密鍵が入っています": "Contains an encrypted private key",
  "わかった": "Got it",
  "秘密鍵（nsec1…）が入っています。秘密鍵を知られると、だれでもあなたになりすませます。送るのをやめました。秘密鍵を消してから送ってください（公開してよいのは npub1… のほうです）。":
    "This contains a private key (nsec1…). Anyone who knows your private key can impersonate you, so it wasn't sent. Remove the private key and try again (npub1… is the one that's safe to share).",
  "パスワードで暗号化した秘密鍵（ncryptsec1…）が入っています。パスワードを当てられると、だれでもあなたになりすませます。送るのをやめました。消してから送ってください。":
    "This contains a password-encrypted private key (ncryptsec1…). Anyone who guesses the password can impersonate you, so it wasn't sent. Remove it and try again.",

  // ─── 本人の確かめ・プライバシーロック（lib/deviceWords.ts・privacyAuth・privacyLock） ───
  "指紋・顔の認証": "fingerprint or face unlock",
  "Noroshi を開きます": "Unlock Noroshi",
  "DM を開きます": "Unlock your DMs",
  "プライバシーロックを使えるようにします": "Turn on privacy lock",
  "この端末で指紋・顔の認証が使えないため使えません（Android の設定 →「セキュリティ」で登録してください）":
    "Not available because fingerprint or face unlock isn't set up on this device (set it up in Android Settings → \"Security\").",
  "この iPhone で Face ID（またはパスコード）が使えないため使えません（設定 →「Face ID とパスコード」）":
    "Not available because Face ID (or a passcode) isn't set up on this iPhone (Settings → \"Face ID & Passcode\").",
  "いま指紋・顔の認証が使えません。しばらく待つか、端末を一度ロックして解除してから、もう一度お試しください":
    "Fingerprint or face unlock isn't available right now. Wait a moment, or lock and unlock your device, then try again.",
  "いま Face ID が使えません。続けて失敗したときは、iPhone を一度ロックしてパスコードで解除すると、また使えます（設定 → Noroshi で Face ID を切ったときは、オンに戻してください）":
    "Face ID isn't available right now. After repeated failures, lock your iPhone and unlock it with your passcode to use it again (if you turned off Face ID in Settings → Noroshi, turn it back on).",
  "ブラウザの Web 版には、指紋・顔で本人を確かめるしくみがないため使えません（iPhone・Android・Mac のアプリで使えます）。":
    "Not available in the web version because browsers can't verify you with fingerprint or face (available in the iPhone, Android and Mac apps).",
  "この版の Mac アプリでは使えません。Mac アプリを新しくすると使えます。": "Not available in this version of the Mac app. Update the Mac app to use it.",
  "この Mac では Touch ID が使えないため使えません。": "Not available because Touch ID can't be used on this Mac.",
  "{name}で確かめられませんでした。もう一度お試しください": (v) => `Couldn't verify with ${trimmed(v.name)}. Please try again.`,
  "{name}で確かめられなかったので、変えませんでした": (v) => `Couldn't verify with ${trimmed(v.name)}, so nothing was changed.`,
  "すぐ": "Immediately",
  "1 分": "1 min",
  "5 分": "5 min",
  "15 分": "15 min",

  // ─── 文字の大きさ・口調（lib/uxPrefs.ts・tone.ts） ───
  "小": "Small",
  "大": "Large",
  "特大": "Extra large",
  "関西弁": "Kansai dialect",
  "武士": "Samurai",
  "ギャル": "Gyaru",

  // ─── アプリの更新（lib/appUpdates.ts） ───
  "ビルドのまま": "Built-in version",
  "ビルドのまま（{channel}）": "Built-in version ({channel})",
  "{when} の更新（{id}）": "Update from {when} ({id})",
  "新しい版を読み込みました。次に開いたときに切り替わります": "A new version was downloaded. It will be used next time you open the app.",
  "いま切り替える": "Switch now",

  // ─── お笑い（lib/comedy.ts。草の段階の名前は出すところで t(word)） ───
  "{label} を取り消しました": "Removed {label}",

  // ─── プロフィールの形（lib/profileLayout.ts） ───
  "名刺": "Card",
  "バナーの上に、名刺を浮かべる": "A profile card floating over the banner",
  "ひろびろ": "Wide",
  "バナーを幅いっぱいに。アイコンは左に重ねる": "Full-width banner with the avatar overlapping on the left",
  "ポスター": "Poster",
  "バナーを大きな写真にして、名前を重ねる": "The banner as a big photo with your name over it",
  "すっきり": "Simple",
  "角の丸いバナーの下に、アイコンと数を横に並べる": "A rounded banner with the avatar and counts in a row below",

  // ─── 季節（lib/kigo.ts の SEASONS） ───

  // ─── 絵文字の並び（lib/emojiData.ts） ───
  "顔": "Faces",
  "手と人": "Hands & people",
  "ハートと記号": "Hearts & symbols",
  "食べ物": "Food",
  "自然と動物": "Nature & animals",
  "もの": "Objects",

  // ─── 干支（lib/eto.ts の ETO。年賀状に出すとき） ───

  // ─── おみくじ（lib/omikuji.ts。運勢・言葉は出すところで t()） ───

  // ─── のろしくん（components/mascot） ───
  "のろしくん：{line}": "Noroshi-kun: {line}",
  "のろしくん（{mood}）": "Noroshi-kun ({mood})",
  "のろしくん（土下座）：{text}": "Noroshi-kun (bowing deeply): {text}",
  "すみません…": "Sorry…",
  "にこにこ": "Smiling",
  "ねむい": "Sleepy",
  "おどろき": "Surprised",
  "土下座": "Bowing deeply",
  "旗をふる": "Waving a flag",
  "ここはまだ静かだね": "It's still quiet here",
  "のんびり待とうか": "Let's wait and relax",
  "けむりが上がるのを待ってるよ": "Waiting for the smoke to rise",
  "なにも無い日も、たまにはいいね": "A quiet day is nice once in a while",
  "通知はまだ来てないよ": "No notifications yet",
  "静かだね…ふあぁ": "So quiet… *yawn*",
  "だれかの反応、待ってるね": "Waiting for someone to react",
  "まだだれとも話してないね": "You haven't talked to anyone yet",
  "最初のひとこと、送ってみる？": "Want to send the first message?",
  "メッセージ、待ってるよ": "Waiting for messages",
  "見つからなかったみたい…": "Looks like nothing was found…",
  "別の言葉で探してみよう": "Let's try other words",
  "うーん、どこだろう？": "Hmm, where could it be?",
  "けむりを集めてるよ…": "Gathering smoke…",
  "リレーに聞いてるよ…": "Asking the relays…",
  "のろしを上げてるよ…": "Sending up smoke signals…",
  "ちょっと待ってね…": "Just a moment…",

  // ─── 知らせ・メニュー・鍵のロック（components/overlay） ───
  "メニューを閉じる": "Close menu",
  "押すと閉じます": "Tap to dismiss",
  "鍵のロックを解除": "Unlock your key",
  "署名・DM を読むために、このブラウザに暗号化して保存した秘密鍵を開きます。保存したときのパスワードを入れてください。":
    "To sign and read DMs, Noroshi needs to open the private key saved encrypted in this browser. Enter the password you used when saving it.",
  "パスワード": "Password",
  "あとで": "Later",
  "パスワードを忘れたときは、控えておいた nsec で「アカウントを追加」からログインし直してください。":
    "If you forgot the password, log in again with your backed-up nsec via \"Add account\".",

  // ─── はじめてのガイド・使い方・規約（components/onboarding・app/help.tsx・app/legal.tsx） ───
  "{n} 枚目": (v) => `Page ${v.n}`,
  "使い方をとばす": "Skip the guide",
  "スキップ": "Skip",
  "前へ": "Back",
  "次へ": "Next",
  "はじめる": "Get started",
  "使い方": "How to use",
  "Web の解説サイトを開く（nsite）": "Open the guide website (nsite)",
  "よくある質問": "FAQ",
  "最終更新：{date}": "Last updated: {date}",
  "連絡先：{contact}": "Contact: {contact}",

  // ─── 色・テーマ（theme/themes.ts） ───
  "ライト": "Light",
  "ダーク": "Dark",
  "炎": "Flame",
  "さくら": "Sakura",
  "ラベンダー": "Lavender",
  "抹茶": "Matcha",
  "藍": "Indigo",
  "紅": "Crimson",
  "金": "Gold",
  "ミント": "Mint",
  "ネオン": "Neon",
  "いつもの": "Classic",
  "Noroshi の色。昼と夜": "Noroshi's colors, light and dark",
  "Sats-OS の焦げ茶とビットコインの橙": "Sats-OS dark brown and bitcoin orange",
  "冷たい金庫の青": "The cold blue of a vault",
  "紫の夜に、稲妻の黄色": "Lightning yellow on a purple night",
  "ブロックを待つ緑の画面": "A green screen waiting for the next block",
  "紙のウォレット。生成りの紙に焦げ茶": "Paper wallet: dark brown on natural paper",
  "和紙と墨": "Washi & ink",
  "昼は和紙に朱、夜は墨の黒": "Vermilion on washi by day, ink black by night",
  "昼は春の桜、夜は夜桜": "Spring blossoms by day, blossoms at night",

  // ─── Kemuri の見た目（theme/storyLook.ts） ───
  "アクセント": "Accent",
  "中": "Medium",

  // ─── 投稿のボタンの形（theme/postLook.ts の ACTION_STYLES） ───
  "もちもち": "Mochi",
  "下に厚みのある、ぷっくりしたボタン。押すとむにっと沈む": "Puffy buttons with depth that squish when tapped",
  "ぷっくりパステル": "Puffy pastel",
  "淡いカプセル。押すと色がぎゅっと濃くなる": "Soft capsules that deepen in color when tapped",
  "にっこり": "Smiley",
  "アイコンに小さな顔。押すと染まって頬が赤くなる": "Icons with tiny faces that blush when tapped",
  "ステッカー": "Sticker",
  "太い線のシールを、少し傾けてぺたっと": "Bold-outlined stickers, slapped on at a tilt",
  "けむり": "Smoke",
  "のろしのけむりの形。押すとけむりが上がる": "Smoke-signal puffs that rise when tapped",
  "キャンディ": "Candy",
  "つやのあるあめ玉。数は右上のバッジに": "Glossy candies with counts in a corner badge",
  "線のアイコンだけ（前の形）": "Just line icons (the old style)",
  "角ばった枠のボタン。押すと橙に塗られて影が付く": "Boxy buttons that fill orange with a shadow when tapped",
  "ターミナル": "Terminal",
  "[↩ 3] [♥ 18] のような、かっこの文字": "Bracketed text like [↩ 3] [♥ 18]",
  "新聞": "Newspaper",
  "細い線で区切った表。済んだら赤い下線": "A table with thin rules; red underline when done",
  "墨の丸。済んだら朱の判子": "Ink circles; a vermilion seal when done",
  "光る線のカプセル。済んだら塗りつぶし": "Glowing outlined capsules; filled when done",
  "選ぶと ▶ が付く、コマンドの並び": "A command menu with ▶ on the selected item",
  "コミック": "Comic",
  "太い線と、ずれた影のボタン": "Bold outlines with offset shadows",

  // ─── 投稿の枠（POST_FRAMES） ───
  "おもち": "Mochi",
  "その人の色の、厚みのあるぷっくりカード。押すとカードごと沈む": "Puffy cards with depth in each person's color; the whole card sinks when tapped",
  "その人の色": "Person's color",
  "カードの左に、人ごとに決まる色の帯": "A color strip on the left, unique to each person",
  "ふんわり色": "Soft tint",
  "カードを、その人の色でうすく塗る": "Cards lightly tinted in each person's color",
  "マスキングテープ": "Washi tape",
  "その人の色のテープでカードを留める": "Cards taped down with each person's color",
  "白いカード": "White cards",
  "角の丸いカードを並べる": "A list of rounded cards",
  "線で区切る": "Divider lines",
  "カードにしない（前の形）": "No cards (the old style)",
  "1 件ずつウィンドウに。上に題の帯と −＋×、ずれた影": "Each post in a window, with a title bar, −＋× and an offset shadow",
  "黒い画面に緑の文字。上に 3 つの丸": "Green text on black, with three dots on top",
  "生成りの紙に、上下の二重線": "Natural paper with double rules top and bottom",
  "和紙の地に墨の線（夜は墨の地）": "Ink lines on washi (ink background at night)",
  "夜の地に、ピンクと水色の二重の線": "Double pink and cyan lines on a night background",
  "青いメッセージの窓に、白い二重の縁": "A blue message window with a double white border",
  "太い線のコマと、ずれた影": "Bold panels with offset shadows",

  // ─── 投稿の並べ方（POST_LAYOUTS） ───
  "まるまる": "Round",
  "アイコンにその人の色の輪、名前は丸い太字。本文は大きめ": "Avatars ringed in each person's color, round bold names, larger text",
  "名前にマーカー": "Highlighted names",
  "名前にその人の色の蛍光ペン。時刻は小さな札、本文は少し大きく": "Names highlighted in each person's color, small time tags, slightly larger text",
  "吹き出し": "Speech bubbles",
  "本文をアイコンから出る吹き出しに入れる": "Text in speech bubbles coming from the avatar",
  "便箋": "Letter paper",
  "上にその人の色の見出し、本文は罫線の上。時刻は消印": "A header in each person's color, text on ruled lines, the time as a postmark",
  "ぎゅっと詰める": "Compact",
  "アイコンと余白を小さく。たくさん読みたいとき": "Smaller avatars and spacing, for reading more at once",
  "アイコンの右に名前と本文（前の形）": "Name and text to the right of the avatar (the old style)",
  "四角いアイコン、等幅の名前と時刻": "Square avatars, monospace names and times",
  "$ のあとに名前。本文も等幅": "Names after a $, monospace text too",
  "名前を明朝の見出しに、本文は明朝の段": "Serif headline names and serif columns of text",
  "明朝の名前に筆の線、名前の 1 文字目の判子": "Serif names with brush strokes and a seal of the first letter",
  "光る輪のアイコン、名前は人ごとのネオンの色": "Glowing avatar rings, names in each person's neon color",
  "名前の札と、顔の絵の横にせりふ。最後に ▼": "A name tag and dialogue beside a portrait, ending with ▼",
  "黄色い名前の札と、しっぽのある吹き出し": "Yellow name tags and speech bubbles with tails",

  // ─── スタンプの並べ方（REACTION_STYLES） ───
  "おもち札": "Mochi chips",
  "厚みのあるぷっくりした札に、スタンプと数": "Puffy chips with depth showing sticker and count",
  "ぷっくり泡": "Puffy bubbles",
  "丸いあめ玉にスタンプ、数は右上のバッジ": "Stickers on round candies, counts in a corner badge",
  "押した人の顔": "Reactors' faces",
  "スタンプの横に、押した人のアイコンを重ねる": "Avatars of people who reacted, stacked next to the sticker",
  "まとめて 1 行": "One line",
  "多い 3 つと合計だけ。押すと全部が開く": "Just the top three and the total; tap to see all",
  "スタンプは大きく": "Big stickers",
  "のろしスタンプ・文字スタンプを大きなタイルで": "Noroshi stickers and text stickers as big tiles",
  "四角いボタン": "Square buttons",
  "絵文字と数の四角いボタン（前の形、Misskey 風）": "Square emoji-and-count buttons (the old, Misskey-like style)",
  "角ばった枠の札。自分のものは橙": "Boxy chips; yours are orange",
  "スタンプ ×8 の等幅の札": "Monospace chips like \"sticker ×8\"",
  "細い線の四角。自分のものは赤": "Thin-lined boxes; yours are red",
  "墨の線の札。自分のものは朱": "Ink-lined chips; yours are vermilion",
  "光る線のカプセル": "Glowing outlined capsules",
  "白い縁の小さな窓": "Small windows with white borders",
  "太い線とずれた影の札。自分のものは黄色": "Bold chips with offset shadows; yours are yellow",

  // ─── リポストの見せ方（REPOST_STYLES） ───
  "けむりのリレー": "Smoke relay",
  "元の人から継いだ人へ、アイコンとけむりでつなぐ": "Links the original poster to the reposter with avatars and smoke",
  "顔を重ねて": "Stacked faces",
  "継いだ人のアイコンを重ねて「〇〇さん ほか N 人」": "Reposters' avatars stacked, with \"X and N others\"",
  "入れ子のカード": "Nested card",
  "元の投稿を、継いだ人の下に小さなカードで": "The original post as a small card under the reposter",
  "緑の帯": "Green banner",
  "上に緑の帯。ふつうの投稿と見分けやすい": "A green banner on top, easy to tell apart from regular posts",
  "文字の 1 行": "One line of text",
  "「のろしを継いだ A → B」（前の形）": "\"Reposted A → B\" (the old style)",
  "ログ": "Log",
  "[RT] の札と、等幅の A → B": "An [RT] tag with a monospace A → B",
  "転載の判子": "Repost seal",
  "赤い「転載」の判子と、継いだ人": "A red \"repost\" seal with the reposter",

  // ─── 組み合わせ（LOOK_PRESETS） ───
  "おすすめ。厚みのあるぷっくりカードとボタン": "Recommended. Puffy cards and buttons with depth",
  "ぽかぽか": "Cozy",
  "その人の色とけむり（前のおすすめ）": "Each person's color and smoke (the previous default)",
  "吹き出しと、にっこりボタン": "Speech bubbles and smiley buttons",
  "お手紙": "Letter",
  "便箋とマスキングテープ": "Letter paper and washi tape",
  "詰めて、たくさん読む": "Compact, to read more",
  "前の形": "Classic",
  "Misskey 風の、はじめの形": "The original Misskey-like style",
  "1 件ずつレトロな OS のウィンドウに": "Each post in a retro OS window",
  "黒い画面に緑の等幅の文字": "Green monospace text on a black screen",
  "新聞・号外": "Newspaper extra",
  "明朝の見出しと二重線。盛り上がると号外": "Serif headlines and double rules; popular posts become an \"extra\"",
  "和紙に墨の字、名前の判子": "Ink writing on washi with name seals",
  "夜の街の光る線": "Glowing lines of the city at night",
  "ゲームのメッセージの窓とコマンド": "A game message window and commands",
  "太い線のコマと吹き出し": "Bold panels and speech bubbles",

  // ─── けむりの輪（STORY_RING_*） ───
  "炎のオレンジ": "Flame orange",
  "アクセントの色": "Accent color",
  "夕焼け": "Sunset",
  "にじ": "Rainbow",
  "灰色の細い輪": "Thin gray ring",
  "うすい同じ色": "Faded same color",
  "輪を出さない": "No ring",
  "緑（Instagram と同じ）": "Green (like Instagram)",
  "ほかと同じ色": "Same as others",
};

export default lib;
