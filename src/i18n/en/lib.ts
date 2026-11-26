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
  "この形式（{mime}）は、撮った場所などの情報を取り除けないので送れません。JPEG か PNG にしてから選んでください":
    "Can't send this format ({mime}) because its location and other metadata can't be removed. Convert it to JPEG or PNG first.",
  "ファイルが壊れているため、撮った場所などの情報を取り除けず、送れませんでした": "The file looks damaged, so its location and other metadata couldn't be removed and it wasn't sent.",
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
  "気になる人、いるかな？": "Anyone catch your eye?",
  "だれかを探しにいこう": "Let's go find someone",
  "まずはのぞいてみよう": "Let's take a look around first",
  "投稿すると、反応が届くよ": "Post something and reactions will arrive",
  "静かだね…ふあぁ": "So quiet… *yawn*",
  "だれかの反応、待ってるね": "Waiting for someone to react",
  "最初のひとこと、送ってみる？": "Want to send the first message?",
  "メッセージ、待ってるよ": "Waiting for messages",
  "だれかに話しかけてみる？": "Want to say hi to someone?",
  "見つからなかったみたい…": "Looks like nothing was found…",
  "別の言葉で探してみよう": "Let's try other words",
  "うーん、どこだろう？": "Hmm, where could it be?",
  "けむりを集めてるよ…": "Gathering smoke…",
  "リレーに聞いてるよ…": "Asking the relays…",
  "投稿を読み込んでるよ…": "Loading posts…",
  "ちょっと待ってね…": "Just a moment…",

  // ─── 知らせ・メニュー・鍵のロック（components/overlay） ───
  "メニューを閉じる": "Close menu",
  "押すか横にはらうと閉じます": "Tap or swipe sideways to dismiss",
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
  "ターミナル": "Terminal",
  "新聞": "Newspaper",
  "コミック": "Comic",

  // ─── 投稿の枠（POST_FRAMES） ───
  "その人の色": "Person's color",

  // ─── 投稿の並べ方（POST_LAYOUTS） ───

  // ─── スタンプの並べ方（REACTION_STYLES） ───

  // ─── リポストの見せ方（REPOST_STYLES） ───

  // ─── 組み合わせ（LOOK_PRESETS） ───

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
