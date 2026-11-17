// 英語の辞書：遊び機能「みんなで遊ぶ」（live8：焚き火部屋・乾杯・絵しりとり・リレー小説・じゃんけん・深夜タイムライン・一斉投稿・会場チェックイン）。
// 機能の名前と説明（lib/play/features.ts）・メニュー（lib/play/screens.ts）・投稿画面の札（components/compose/play/live8.tsx）・
// 手の名前（lib/play/janken.ts）・フィードの名前「深夜」は t(変数) で引くので、ここに手で足している
import type { Dict } from "../index";
import { plural } from "../plural";

const playLive8: Dict = {
  // ── 機能の名前と説明（lib/play/features.ts）
  "焚き火部屋": "Campfire room",
  "同じ部屋にいる人の顔を焚き火のまわりに並べます（入っているあいだ「いる」を公開の一時イベントで出します。だれでも読めます）":
    "Shows the faces of people in the same room around a campfire (while you're in, you publish a public ephemeral \"I'm here\" event that anyone can read)",
  "乾杯ボタン": "Cheers button",
  "焚き火部屋に乾杯のボタンを出します。同じ 10 秒のあいだに押した人どうしで乾杯（押したことは公開の一時イベントです）":
    "Adds a cheers button to the campfire room. People who press it within the same 10 seconds cheer together (pressing it publishes a public ephemeral event)",
  "絵しりとり": "Drawing chain",
  "落書きの返信のつながりを、1 本の絵の列として読めます（投稿の「⋯」→「そのほか…」）": "Read a chain of doodle replies as one strip of drawings (post ⋯ → More…)",
  "リレー小説・連歌": "Relay story",
  "返信のつながりのいちばん長い 1 本を、本のように続けて読めます（投稿の「⋯」→「そのほか…」）": "Read the longest chain of replies as one continuous story (post ⋯ → More…)",
  "じゃんけん": "Rock paper scissors",
  "投稿画面でじゃんけんを出せます。手はハッシュにして隠し、相手が返信で手を出したあとに明かします":
    "Play rock paper scissors from the composer. Your hand is hidden as a hash and revealed after others reply with theirs",
  "深夜タイムライン": "Midnight timeline",
  "0〜4 時（端末の時刻）だけ開くフィードをホームに出します。そこで書く投稿は朝 5 時に消えるようにできます":
    "Adds a home feed that's only open from midnight to 5 a.m. (device time). Posts written then can expire at 5 a.m.",
  "一斉投稿モード": "Big bang mode",
  "日付から決まる 1 日 1 回の時刻に、みんなで一斉に投稿します（iPhone・Android は端末の通知で知らせます）":
    "Everyone posts at once at a daily time derived from the date (iPhone and Android get a device notification)",
  "会場チェックイン": "Venue check-in",
  "主催者は会場の QR を出し、参加者は QR から主催者に DM でチェックインを知らせます。バッジは主催者が確かめてから贈ります":
    "Hosts show a venue QR code; attendees check in by DMing the host from it. The host awards badges after checking",

  // ── メニュー（lib/play/screens.ts）
  "一斉投稿": "Big bang",
  "いまいる人と": "With who's here",
  "同じ部屋に入った人の顔を、焚き火のまわりに並べる": "Shows the faces of people in the same room around a campfire",
  "1 日 1 回みんなで": "Once a day, together",
  "日付から決まる時刻に、みんなで一斉に投稿する": "Everyone posts at once at a time derived from the date",
  "チェックイン": "Check-in",
  "会場の QR": "Venue QR",
  "会場の QR を出し、チェックインした人にバッジを贈る": "Show a venue QR code and award badges to people who check in",

  // ── 投稿画面の札（components/compose/play/live8.tsx）
  "じゃんけんを出す": "Play rock paper scissors",
  "朝までで消す": "Expire by morning",
  "一斉に上げる": "Post in the big bang",
  "一斉に": "Big bang",
  "じゃんけんを出します": "Playing rock paper scissors",
  "手はハッシュにして隠します。相手が返信で手を出したあと、この投稿を開いたときに Noroshi が手を明かします（手と乱数はこの端末にだけ覚えます）":
    "Your hand is hidden as a hash. After others reply with theirs, Noroshi reveals your hand when you open this post (your hand and salt are kept only on this device)",
  "出す手": "Your hand",
  "じゃんけん…ぽん！ 返信で ✊・✌️・✋ を出してね": "Rock, paper, scissors… shoot! Reply with ✊, ✌️ or ✋",
  "朝 5 時に消える投稿にします": "This post expires at 5 a.m.",
  "期限（NIP-40）を付けます。期限を読まないクライアント・リレーでは残ることがあります": "Adds an expiration (NIP-40). Clients and relays that ignore it may keep the post",
  "一斉投稿として上げます": "Posting in the big bang",
  "いまは一斉投稿の時間です。タグ #noroshi-bigbang が付き、一斉投稿の画面に集まります": "It's big bang time. The #noroshi-bigbang tag is added and the post shows up on the big bang screen",
  "深夜": "Midnight",

  // ── じゃんけん（lib/play/janken.ts・components/note/play/live8.tsx）
  "グー": "Rock",
  "チョキ": "Scissors",
  "パー": "Paper",
  "{hand}！": (v) => `${v.hand}!`,
  "{hand} を出しました。結果は、出した人が手を明かすと出ます": (v) => `You played ${v.hand}. The result appears when the poster reveals their hand`,
  "{hand} を出しました": (v) => `You played ${v.hand}`,
  "{hand} を出す": (v) => `Play ${v.hand}`,
  "{hand} でした！（じゃんけんの答え合わせ）": (v) => `It was ${v.hand}! (rock paper scissors reveal)`,
  "じゃんけんの手を明かしました": "Revealed your rock paper scissors hand",
  "まだだれも手を出していません": "No one has played yet",
  "{n} 人が手を出しました（この端末には出した手がないので、明かせません）": (v) =>
    `${plural(v.n, "person has", "people have")} played (your hand isn't on this device, so it can't be revealed)`,
  "{n} 人が手を出しました。出した人が手を明かすと、結果が出ます": (v) => `${plural(v.n, "person has", "people have")} played. The result appears when the poster reveals their hand`,
  "出した手：{hand}": (v) => `Poster's hand: ${v.hand}`,
  "あいこ": "Draw",
  "勝ち": "Win",
  "負け": "Lose",
  "手を明かす前に出した人がいませんでした": "No one played before the hand was revealed",
  "手はハッシュで隠してあります": "The hand is hidden as a hash",
  "結果は、投稿を開くと見られます": "Open the post to see the result",
  "じゃんけんで {hand} を出した": (v) => `Played ${v.hand}`,
  "じゃんけんの答え合わせ：{hand}": (v) => `Reveal: ${v.hand}`,

  // ── 焚き火部屋・乾杯（app/campfire.tsx）
  "{name}（自分）": (v) => `${v.name} (you)`,
  "入っているあいだ、「この部屋にいる」ことを 1 分ごとに公開の一時イベントで出します。だれでも読めます（同じ部屋の名前で見れば、だれがいるかがわかります）。出ていく・画面を離れると止まります":
    "While you're in, Noroshi publishes \"I'm in this room\" as a public ephemeral event every minute. Anyone can read it (anyone watching the same room name can see who's here). It stops when you leave or close this screen",
  "部屋「{room}」": (v) => `Room "${v.room}"`,
  "出ていく": "Leave",
  "{n} 人がいます（フォローしていない {m} 人は出していません）": (v) => `${v.n} here (${v.m} you don't follow hidden)`,
  "{n} 人がいます": (v) => `${v.n} here`,
  "乾杯！": "Cheers!",
  "同じ {n} 秒のあいだに押した人どうしで乾杯になります": (v) => `People who press within the same ${v.n} seconds cheer together`,
  "同じ名前の部屋に入った人どうしが見えます（24 文字まで）": "People in a room with the same name can see each other (up to 24 characters)",
  "部屋に入る": "Enter room",
  "フォローしている人だけ表示": "Only show people you follow",
  "署名アプリ（リモート署名）でログインしていると、1 分ごとに署名の確認が出ることがあります": "If you log in with a signer app (remote signing), it may ask you to approve a signature every minute",
  "🍻 {name} さんと乾杯！": (v) => `🍻 Cheers with ${v.name}!`,

  // ── 会場チェックイン（app/checkin）
  "チェックインのリンクを読めませんでした": "Couldn't read this check-in link",
  "（名前を読み込んでいます）": "(Loading name)",
  "「{name}」にチェックインしました": (v) => `Checked in to "${v.name}"`,
  "主催": "Host",
  "これは自分が出した会場の QR です": "This is your own venue QR code",
  "チェックインを主催者に知らせました": "Your check-in was sent to the host",
  "バッジは、主催者が確かめてから贈ります。届いたら、バッジの画面に出ます": "The host awards the badge after checking. When it arrives, it shows on your badges screen",
  "主催者との DM を開く": "Open DM with the host",
  "チェックインする": "Check in",
  "押すと、主催者に暗号化した DM（NIP-17）で「チェックインしました」と送ります。開いただけでは何も送りません":
    "Tapping sends \"checked in\" to the host as an encrypted DM (NIP-17). Just opening this page sends nothing",
  "会場でチェックインした人に贈るバッジ": "A badge for people who checked in at the venue",
  "会場の QR を出すには、署名方式でログインしてください": "Log in with a signing method to show a venue QR code",
  "会場で贈るバッジを選ぶと、会場に出す QR が出ます。参加者が QR を開いてチェックインすると、あなたに DM が届きます。バッジは、届いた一覧から確かめて贈ります":
    "Pick the badge to award at the venue to get a QR code to display. When attendees open it and check in, you get a DM. Award badges from the list after checking",
  "自分のバッジ": "Your badges",
  "「{name}」で会場の QR を出す": (v) => `Show venue QR for "${v.name}"`,
  "QR を出す": "Show QR",
  "例：のろし会 2026": "e.g. Noroshi meetup 2026",
  "バッジを作って QR を出す": "Create badge and show QR",
  "バッジを贈りました": "Badge awarded",
  "このバッジでは QR を作れません": "Can't make a QR code for this badge",
  "QR はスマホのカメラで読むと Noroshi が開きます。写真に撮れば会場の外からも開けるので、バッジは顔ぶれを確かめてから贈ってください":
    "Scanning the QR code with a phone camera opens Noroshi. A photo of it works from outside the venue too, so check who's there before awarding badges",
  "チェックインした人（{n} 人）": (v) => `Checked in (${v.n})`,
  "まだだれもチェックインしていません（届いた DM から数えます）": "No one has checked in yet (counted from DMs you receive)",
  "贈りました": "Awarded",
  "{name} にバッジを贈る": (v) => `Award badge to ${v.name}`,

  // ── リレー小説・絵しりとり（app/novel・app/shiritori）
  "{n} 番目の続き": (v) => `Continuation ${v.n}`,
  "この投稿を開く": "Open this post",
  "リレー小説": "Relay story",
  "投稿が見つかりませんでした": "Couldn't find the post",
  "いちばん長く続く 1 本を、はじめから順に並べています（{n} 人で書いた {m} 段）": (v) => `The longest chain, from the beginning (${plural(v.m, "part", "parts")} by ${plural(v.n, "person", "people")})`,
  "続きを書く": "Write the next part",
  "ほかの続き": "Other continuations",
  "途中で分かれた続きです。押すと、そこから読みます": "Continuations that branched off. Tap one to read from there",
  "はじまりから分かれた": "Branched from the beginning",
  "{n} 番目から分かれた": (v) => `Branched from part ${v.n}`,
  "{n} 番目の絵": (v) => `Drawing ${v.n}`,
  "いちばん長く続く 1 本を、はじめから順に並べています（絵 {n} 枚）": (v) => `The longest chain, from the beginning (${plural(v.n, "drawing", "drawings")})`,
  "落書きで続ける": "Continue with a doodle",
  "{n} 枚目から分かれた": (v) => `Branched from drawing ${v.n}`,
  "本のように読む": "Read as a story",
  "絵しりとりで読む": "Read as a drawing chain",

  // ── 深夜タイムライン（components/live/MidnightFeed.tsx・ホーム）
  "{name}はオフになっています": (v) => `${v.name} is turned off`,
  "設定 →「遊び機能」でオンにすると、ここで使えます": "Turn it on in Settings → Fun features to use it here",
  "深夜タイムラインはオフになっています": "Midnight timeline is turned off",
  "深夜タイムラインは 0 時から 5 時まで開きます": "The midnight timeline is open from midnight to 5 a.m.",
  "開くまで、あと {h} 時間 {m} 分です": (v) => `Opens in ${v.h} h ${v.m} min`,
  "開くまで、あと {m} 分です": (v) => `Opens in ${v.m} min`,
  "今夜はまだだれも投稿していません": "No one has posted tonight yet",

  // ── 一斉投稿（app/bigbang.tsx・components/live/bigBangNotice.ts）
  "一斉投稿の時間です": "It's big bang time",
  "いまから 5 分のあいだ、みんなで一斉に投稿しましょう": "For the next 5 minutes, let's all post at once",
  "いまが一斉投稿の時間です！": "It's big bang time now!",
  "今日の一斉投稿は {time}": (v) => `Today's big bang is at ${v.time}`,
  "日本時間 {jst}。時刻は日付から決まり、だれが見ても同じです。前後 5 分に「一斉に上げる」を付けて書いた投稿が、ここに集まります": (v) =>
    `${v.jst} Japan time. The time is derived from the date and is the same for everyone. Posts written within 5 minutes of it with "Post in the big bang" gather here`,
  "その時刻に、この端末の通知でお知らせします（通知を許可しているとき）": "This device notifies you at that time (if notifications are allowed)",
  "今日の一斉投稿（{time}）": (v) => `Today's big bang (${v.time})`,
  "きのうの一斉投稿（{time}）": (v) => `Yesterday's big bang (${v.time})`,
  "この時間の一斉投稿はまだありません": "No big bang posts for this time yet",
};

export default playLive8;
