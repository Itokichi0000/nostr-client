// 英語の辞書：遊び機能「反応と通知の演出」（react4：燃える投稿・リアクションの雨・Zap コメントの吹き出し・連打リアクション・合いの手・
// 伝書鳩・Zap の着信音と振動・今日の焚き火・割り勘 Zap・投げ銭の瓶）。機能の名前と説明（lib/play/features.ts）・メニュー（lib/play/screens.ts）・
// 炎の段階・火の大きさ（lib/play/reactMath.ts）・締め切りの札は t(変数) で引くので、ここに手で足している
import type { Dict } from "../index";
import { plural } from "../plural";

const playReact4: Dict = {
  // ── 機能の名前と説明（lib/play/features.ts）
  "燃える投稿": "Burning posts",
  "盛り上がっている投稿を、反応の数でくすぶり中・のろし中・大炎上・天まで届くの 4 段階で出します": "Shows lively posts in four stages by reactions: smoldering, signal fire, blazing and sky-high",
  "リアクションの雨": "Reaction rain",
  "アプリを開いているあいだに自分の投稿へ届いたリアクションの絵文字が、画面に降ります": "Reaction emoji sent to your posts while the app is open rain down the screen",
  "Zap コメントの吹き出し": "Zap comment bubbles",
  "スレッドで開いた投稿の下に、届いた Zap のひとことを額と一緒に吹き出しで並べます": "Shows Zap comments and amounts as bubbles under the post you open in a thread",
  "連打リアクション": "Rapid reaction",
  "投稿の「⋯」→「そのほか」から、押した回数を 1 つのリアクションにまとめて送れます（ほかのアプリでは 1 つに見えます）": "From a post's ⋯ → More, tap as many times as you like and send it as one reaction (other apps see a single reaction)",
  "合いの手": "Chime-ins",
  "リアクションを選ぶところに「わかる」「それな」などの文字の並びを出します（並びは変えられます）": "Adds a row of quick text reactions like \"so true\" to the reaction picker (you can edit the row)",
  "伝書鳩": "Carrier pigeon",
  "アプリを開いているあいだに返信・DM が届くと、画面の端から鳩が飛んできて知らせます": "When a reply or DM arrives while the app is open, a pigeon flies across the screen",
  "Zap の着信音と振動": "Zap chime and buzz",
  "受け取った Zap の額で、震え方と音を 3 段階に変えます": "Changes the vibration and sound for received Zaps in three steps by amount",
  "今日の焚き火": "Daily fire",
  "その日の投稿・反応・Zap を 1 枚にまとめます（メニューの「遊び場」。iPhone・Android は夜に端末の通知でも）": "Sums up the day's posts, reactions and Zaps on one card (in the menu's Playground; on iPhone and Android also as a notification at night)",
  "割り勘 Zap": "Split Zap",
  "Zap の画面で人を足して、割合を決めて分けて送れます（送る前に、だれにいくら送るかを確かめます）": "Add people on the Zap screen and split the amount by share (you confirm who gets how much before sending)",
  "投げ銭の瓶": "Tip jar",
  "目標の額を決めた瓶（NIP-75 の Zap ゴール）をプロフィールに置けます。集まった額が瓶にたまります": "Put a jar with a target amount (a NIP-75 Zap goal) on your profile. Zaps fill it up",

  // ── メニュー（lib/play/screens.ts）
  "1 日のふり返り": "Look back on today",
  "その日の投稿・反応・Zap を 1 枚のカードで": "Today's posts, reactions and Zaps on one card",

  // ── 燃える投稿（lib/play/reactMath.ts の BURN_LABELS）
  "くすぶり中": "Smoldering",
  "大炎上": "Blazing",
  "天まで届く": "Sky-high",

  // ── 連打リアクション
  "（連打 {n} 回）": (v) => ` (tapped ${v.n} ${plural(v.n, "time", "times")})`,
  "連打する": "Rapid react",
  "押した回数を 1 つのリアクションにまとめて送ります": "Sends all your taps as a single reaction",
  "押した回数を 1 つのリアクションにまとめて送ります（{max} 回まで。ほかのアプリでは 1 つに見えます）": "Sends all your taps as a single reaction (up to {max}; other apps see one reaction)",
  "連打する（いま {n} 回）": "Tap (now {n})",
  "{emoji} ×{n} を送りました": "Sent {emoji} ×{n}",
  "{n} 回ぶん送る": (v) => `Send ${v.n} ${plural(v.n, "tap", "taps")}`,
  "押してから送る": "Tap first",

  // ── 合いの手
  "合いの手「{text}」を取り消す": "Remove chime-in \"{text}\"",
  "合いの手「{text}」を送る": "Send chime-in \"{text}\"",
  "合いの手を 1 つ以上入れてください": "Enter at least one chime-in",
  "合いの手の並びを覚えました（{n} 個）": "Saved your chime-ins ({n})",
  "合いの手の並び": "Chime-ins",
  "読点（、）かカンマで区切ります。{max} 個まで、1 つ {chars} 文字まで": "Separate with commas. Up to {max}, {chars} characters each",
  "合いの手を覚える": "Save chime-ins",
  "はじめの並びに戻す": "Reset to defaults",

  // ── Zap コメントの吹き出し
  "Zap のひとこと": "Zap comments",
  "名前を出さない人": "Anonymous",
  "{name} から ⚡ {sats} sats：{comment}": "⚡ {sats} sats from {name}: {comment}",

  // ── 今日の焚き火
  "今日の焚き火はいまは使えません": "Daily fire isn't available right now",
  "ログインすると、その日の焚き火が見られます": "Log in to see your daily fire",
  "もらった返信": "Replies received",
  "送った Zap": "Zaps sent",
  "{n} 回 · {sats} sats": "{n} · {sats} sats",
  "前の日": "Previous",
  "次の日": "Next",
  "今日（{day}）": "Today ({day})",
  "きのう（{day}）": "Yesterday ({day})",
  "{day} の焚き火：{fire}。投稿 {posts}、反応 {reactions}、返信 {replies}、もらった Zap {zaps} sats": "Fire for {day}: {fire}. {posts} posts, {reactions} reactions, {replies} replies, {zaps} sats in Zaps received",
  "{n} 日続いています。今日のうちに投稿すると続きます": (v) => `${v.n}-day streak. Post today to keep it going`,
  "{n} 日続けて投稿しています": (v) => `You've posted ${v.n} ${plural(v.n, "day", "days")} in a row`,
  "数えているのは、この端末の Noroshi で上げた投稿と、アプリを開いているあいだに届いた反応・Zap だけです（端末の中だけに置いています）。":
    "Only counts posts made with Noroshi on this device and reactions and Zaps that arrived while the app was open (kept on this device only).",
  "まだ火がついていません": "No fire yet",
  "小さな火": "A small flame",
  "大きな焚き火": "Big bonfire",
  "キャンプファイヤー": "Huge bonfire",
  "今日の投稿・反応・Zap を 1 枚にまとめました。ふり返ってみましょう": "Today's posts, reactions and Zaps are on one card. Take a look back",
  "通知が許可されていないため、夜の知らせは出せません（端末の設定で Noroshi の通知を許可してください）": "Notifications aren't allowed, so the nightly notice can't be shown (allow notifications for Noroshi in your device settings)",
  "今日の焚き火を知らせる時": "When to send the daily fire notice",
  "夜に端末の通知で知らせる": "Notify me at night",
  "知らせる時": "Notice time",
  "今日の焚き火を知らせる時：{h} 時": "Daily fire notice: {h}:00",

  // ── 割り勘 Zap
  "割り勘 Zap はいまは使えません": "Split Zap isn't available right now",
  "送る相手が見つかりません": "Couldn't find who to send to",
  "割り勘 Zap は、ウォレットをつないでいるときだけ送れます": "Split Zaps can only be sent with a connected wallet",
  "分ける人を足してください": "Add someone to split with",
  "{n} 人で分けるには、{n} sats 以上が要ります": "Splitting among {n} people needs at least {n} sats",
  "割り勘で {sats} sats を送りますか？": "Send {sats} sats as a split Zap?",
  "額とひとことは、リンクから入ったものです。": "The amount and message came from a link.",
  "額とひとことはリンクから入ったものです。送る前に、額と相手を確かめてください": "The amount and message came from a link. Check the amount and recipients before sending.",
  "次の {n} 人に、1 人ずつ順に送ります。\n{lines}": "This sends to these {n} people one by one:\n{lines}",
  "・{name}：{sats} sats": "• {name}: {sats} sats",
  "{name}（{error}）": "{name} ({error})",
  "⚡ {n} 人に合わせて {sats} sats を送りました": (v) => `⚡ Sent ${v.sats} sats to ${v.n} ${plural(v.n, "person", "people")}`,
  "{n} 人に {sats} sats を送りました。送れなかった人がいます": (v) => `Sent ${v.sats} sats to ${v.n} ${plural(v.n, "person", "people")}. Some couldn't be paid`,
  "割り勘 Zap を送れませんでした": "Couldn't send the split Zap",
  "合計の額を、割合で分けて 1 人ずつ Zap します。だれも 1 sats より少なくはなりません": "Splits the total by share and Zaps each person in turn. Nobody gets less than 1 sat",
  "合計の額（sats）": "Total (sats)",
  "割り勘のひとこと": "Split Zap comment",
  "分ける人を足す": "Add people",
  "{sats} sats を割り勘で送る": "Split {sats} sats",
  "割り勘で分ける人を選ぶ": "Choose people to split with",
  "足さない": "Add no one",
  "{name} に {sats} sats": "{sats} sats to {name}",
  "割り勘で送る（ほかの人にも分ける）": "Split Zap (share with others)",
  "割り勘で送る": "Split Zap",
  "人を足して、割合を決めて分けて送ります": "Add people and split by share",

  // ── 投げ銭の瓶
  "投げ銭の瓶を置く": "Put out a tip jar",
  "投げ銭の瓶はいまは使えません": "Tip jar isn't available right now",
  "瓶の題を入れてください": "Enter a title for the jar",
  "目標の額を 1 sats 以上で入れてください": "Enter a target of at least 1 sat",
  "瓶を置きました": "Your tip jar is out",
  "瓶はだれでも見られる公開のイベントです（NIP-75 の Zap ゴール）。Zap はあなたのライトニングアドレスに直接届きます": "The jar is a public event anyone can see (a NIP-75 Zap goal). Zaps go straight to your Lightning address",
  "たとえば：新しいマイク": "e.g. A new microphone",
  "瓶の題": "Jar title",
  "目標の額（sats）": "Target (sats)",
  "瓶のひとこと": "Jar note",
  "瓶を置く": "Put out the jar",
  "目標の額を決めた瓶を置くと、Zap が瓶にたまっていきます（NIP-75 の Zap ゴール）": "Put out a jar with a target and Zaps fill it up (a NIP-75 Zap goal)",
  "瓶をしまいますか？": "Put away the jar?",
  "瓶を消すように頼みます（リレーによっては残ることがあります）。集まった Zap は戻りません": "This asks relays to delete the jar (some relays may keep it). Zaps already received stay with you",
  "瓶をしまいました": "Jar put away",
  "投げ銭の瓶「{title}」：{raised} / {target} sats（{percent}%）": "Tip jar \"{title}\": {raised} / {target} sats ({percent}%)",
  "{raised} / {target} sats（{percent}%）": "{raised} / {target} sats ({percent}%)",
  "{n} 回の Zap": (v) => `${v.n} ${plural(v.n, "Zap", "Zaps")}`,
  "まだ Zap はありません": "No Zaps yet",
  "{time} まで": "Until {time}",
  "瓶に Zap する": "Zap the jar",
  "瓶をしまう": "Put away jar",
  "瓶を作れませんでした": "Couldn't create the jar",
};

export default playReact4;
