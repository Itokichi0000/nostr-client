// 英語の辞書：遊び機能「投稿を作る」の 2（合言葉投稿・俳句モード・語尾フィルター・酔っ払いガード・タイプライター音・投稿ルーレット・使い捨て投稿）。
// 機能の名前と説明（lib/play/features.ts）・札の名前（components/compose/play）・口調の名前（lib/dialect.ts）は t(変数) で引くので、
// 確かめるスクリプトには見えない。足したら、ここに手で足す
import type { Dict } from "../index";

const playPost2: Dict = {
  // ── 機能の名前と説明（lib/play/features.ts）
  "合言葉投稿": "Secret-word posts",
  "合言葉を知っている人だけが読める投稿を作れます（短い合言葉は破られます。本当の秘密には DM を）": "Write posts only people who know the secret word can read (short words can be cracked — use DMs for real secrets)",
  "俳句モード": "Haiku mode",
  "5・7・5 の音を数えながら書けます。俳句・川柳の投稿は短冊の形で出ます": "Counts the 5-7-5 sounds as you write. Haiku and senryu posts appear as a vertical poem strip",
  "語尾フィルター": "Dialect filter",
  "投稿の文を、関西弁・武士語などの口調に変えるボタンを出します": "Adds a button that rewrites your Japanese post in a dialect such as Kansai or samurai speech",
  "酔っ払いガード": "Drunk guard",
  "決めた時間帯に投稿するとき、送る前にかんたんな計算問題を出します": "Asks a simple math question before posting during the hours you choose",
  "タイプライター音": "Typewriter sounds",
  "投稿を打つたびに打鍵の音、送るときにベルの音を鳴らします（効果音がオンのとき）": "Plays a key click as you type a post and a bell when you send it (when sound effects are on)",
  "投稿ルーレット": "Draft roulette",
  "下書きの一覧に、くじで 1 つ選んで開くボタンを出します（送るのは自分で）": "Adds a button to your drafts that picks one at random and opens it (you still send it yourself)",
  "使い捨て投稿": "Burner posts",
  "その場で作ってすぐ捨てる鍵で、名前のない投稿を上げる画面（メニューに出ます）": "A screen for posting without your name, using a key made on the spot and thrown away (appears in the menu)",

  // ── 合言葉投稿（書く）
  "合言葉で包む": "Lock with a secret word",
  "合言葉": "Secret word",
  "合言葉（4 文字以上）": "Secret word (4+ characters)",
  "合言葉のヒント": "Hint for the secret word",
  "ヒント（だれでも読めます。なくてもよい）": "Hint (anyone can read it; optional)",
  "短い合言葉は総当たりで破られます。本当の秘密には DM を": "Short secret words can be cracked by brute force. Use DMs for real secrets",
  "本文だけを包みます（写真・動画は包めません）。合言葉はどこにも保存しません。": "Only the text is locked (photos and videos can't be). The secret word is never saved anywhere.",
  "合言葉を 4 文字以上で入れてください": "Enter a secret word of at least 4 characters",
  "合言葉が長すぎます": "The secret word is too long",
  "合言葉で包む本文を書いてください": "Write the text to lock",
  "合言葉で包む投稿には、写真・動画を付けられません": "Posts locked with a secret word can't have photos or videos",
  "合言葉で包める長さをこえています": "The text is too long to lock with a secret word",
  "🔑 合言葉で読める投稿です（Noroshi）": "🔑 This post can be read with a secret word (Noroshi)",

  // ── 合言葉投稿（読む）
  "合言葉で読める投稿": "Locked with a secret word",
  "合言葉で開けた投稿": "Unlocked with the secret word",
  "ヒント：{hint}": "Hint: {hint}",
  "合言葉を入れる": "Enter the secret word",
  "開けています…": "Unlocking…",
  "開ける": "Unlock",
  "合言葉が違います": "Wrong secret word",
  "しまう": "Lock again",

  // ── 俳句モード
  "俳句・川柳にする": "Make it a haiku",
  "俳句": "Haiku",
  "上五": "First",
  "中七": "Middle",
  "下五": "Last",
  "{name}：{n} 音より多い（目安 {want} 音）": "{name}: more than {n} sounds (aim for {want})",
  "{name}：{n} 音（目安 {want} 音）": "{name}: {n} sounds (aim for {want})",
  "よみ": "Reading",
  "{name}のよみ（かな）": "Reading of {name} (in kana)",
  "かなで打つと、音を数えられます": "Type it in kana to count the sounds",
  "5・7・5 にそろっています": "It fits 5-7-5",
  "漢字・英数字の句は、よみを入れると数えられます（このままでも送れます）": "Lines with kanji or letters can be counted if you add a reading (you can post as is)",
  "5・7・5 に合っていません（このままでも送れます）": "It doesn't fit 5-7-5 (you can post as is)",
  "句を書いてください": "Write a verse",
  "短冊：{text}": "Poem strip: {text}",

  // ── 語尾フィルター
  "語尾を変える": "Change the dialect",
  "語尾": "Dialect",
  "口調：{name}": "Dialect: {name}",
  "例：{sample}": "e.g. {sample}",
  "変換する": "Convert",
  "先に本文を書いてください": "Write some text first",
  "この文には変えられる言葉がありませんでした": "Nothing in this text could be converted",
  "武士語": "Samurai",
  "お嬢様言葉": "Lady",

  // ── 酔っ払いガード
  "酔っ払いガード：{a} ＋ {b} は？": "Drunk guard: what is {a} + {b}?",
  "ちがいます。投稿は送っていません（少し休んでから、もう一度どうぞ）": "Not quite. Your post was not sent (take a break and try again)",
  "酔っ払いガードのはじまり": "Drunk guard starts",
  "酔っ払いガードのおわり": "Drunk guard ends",
  "はじまり": "From",
  "おわり": "Until",
  "酔っ払いガードのはじまり：{h} 時": "Drunk guard starts at {h}:00",
  "酔っ払いガードのおわり：{h} 時": "Drunk guard ends at {h}:00",
  "はじまりとおわりが同じ時なので、計算問題は出ません。": "Start and end are the same hour, so no math question will be asked.",

  // ── 投稿ルーレット
  "ルーレットで選ぶ": "Spin the roulette",
  "下書きからくじで 1 つ選んで、投稿画面を開きます（送りません）": "Picks one draft at random and opens the composer (nothing is sent)",
  "ルーレットで選びました。送るかどうかは、読んでから決めてください": "The roulette picked this one. Read it before deciding whether to send",

  // ── 使い捨て投稿
  "使い捨て": "Burner",
  "名前を出さずに": "No name",
  "その場で作って捨てる鍵で、名前のない投稿を上げる": "Post without your name using a throwaway key",
  "使い捨て投稿はオフになっています": "Burner posts are turned off",
  "ブラウザと Mac アプリで、設定 →「遊び機能」でオンにすると使えます（iPhone・Android にはありません）": "Turn it on in Settings → Fun features, in the browser or the Mac app (not available on iPhone or Android)",
  "その場で作った鍵で上げて、鍵をすぐ捨てます": "Posted with a key made on the spot, then the key is thrown away",
  "だれが書いたかは残りませんが、リレーには IP が見えます。消すことはできません。": "Nothing records who wrote it, but relays can see your IP address. It can't be deleted.",
  "送るのは、ふだんと同じリレーへの同じ接続です。リレーの運営者には、あなたのアカウントと結びつけられることがあります。写真・メンションは付けられません。1 分に 1 回まで。":
    "It is sent over the same connections to the same relays you normally use, so a relay operator may be able to link it to your account. No photos or mentions. Once per minute.",
  "使い捨て投稿の本文": "Burner post text",
  "名前を出さずに言いたいこと": "Something to say without your name",
  "使い捨ての鍵で上げる": "Post with a throwaway key",
  "使い捨ての鍵で上げますか？": "Post with a throwaway key?",
  "使い捨ての鍵で上げました。鍵は捨てました": "Posted with a throwaway key. The key is gone",
  "{n} 文字までにしてください": "Keep it within {n} characters",
  "使い捨て投稿は 1 分に 1 回までです": "Burner posts are limited to one per minute",
  "使い捨て投稿は 1 分に 1 回までです（あと {n} 秒）": "Burner posts are limited to one per minute ({n}s left)",
  "上げた投稿は、もうあなたのものとして消せません。": "You can no longer delete this post as its author.",
  "上げた投稿を見る": "View the post",
};

export default playPost2;
