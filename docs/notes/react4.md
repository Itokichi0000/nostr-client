# react4：反応と通知の演出（フェーズ 4）

roadmap の「6. フェーズ 4」の 10 個を入れた（どれも group "react"）。計算は `src/lib/play/reactMath.ts`（部品を持たない。`tests/unit/reactMath.test.ts`）、
届いたときの演出は `src/lib/play/liveFx.ts`、英語は `src/i18n/en/playReact4.ts`。ライブラリ・ネイティブの部品は足していない（EAS Update で届く）。

## 入れたもの

| 機能 | フラグ（初期） | 入り口・しくみ | NIP／独自のタグ |
| --- | --- | --- | --- |
| 燃える投稿 | `burningPosts`（オン） | 投稿の行の「のろし中」を 4 段階に：くすぶり中（3 時間で 5 件）・のろし中（3 時間で 10 件）・大炎上（24 時間で 30 件）・天まで届く（24 時間で 100 件）。左の線の太さと色・札の色・炎の大きさで出す（動かさない）。`note/hot.tsx` の `useHeat`（段階が変わったときだけ描き直す）。オフなら前からの「のろし中」だけ | — |
| リアクションの雨 | `reactionRain`（オフ・kind fx） | 開いているあいだに自分の投稿へ届いたリアクション（署名を確かめ、出さない通知でないもの）を、1.2 秒まとめて `playFx({ kind: "emojiRain" })`。5 秒に 1 回まで。+ はハート、カスタム絵文字・- は降らせない | — |
| Zap コメントの吹き出し | `zapBubbles`（オン） | スレッドの主役の投稿の下（`note/ZapBubbles.tsx`）。この投稿への受領（#e）を `genuineGate`・`readZapReceipt`・投稿した人の Zap のサーバーか（`isOwnZapProvider`。開発リレーでは見ない）で確かめ、ひとことのあるものを新しい順に 5 つ。名前を出さない Zap は名前・アイコンを出さない。ミュートした人のものは出さない。開いたあとに届いたものだけ、ぽんっと出す | NIP-57 |
| 連打リアクション | `rapidReact`（オフ） | 投稿の「⋯」→「そのほか」→「連打する」（いまの ＋ の長押しとはぶつからない）。シートの大きなボタンを押した回数を数え、「N 回ぶん送る」で 1 つの kind 7 に。送るのは「よく使う」の先頭（`prefs.quickReaction`）。同じ中身をもう付けていたら取り消してから付け直す。札に「×N」（中身ごとの回数の合計。2 回から。オンのときだけ） | 独自タグ `["noroshi-count","1〜100"]`（`customEvents.ts`・`docs/custom-events.md`） |
| 合いの手 | `chimeIn`（オン） | リアクションを選ぶシートの上に文字の並び（`note/reactPlay.tsx` の `ChimeRow`）。押すとその文字で kind 7。「最近」の絵文字には入れない。並びは 設定 →「遊び機能」の細かい設定（`settings/play/react4.tsx`。12 個・1 つ 12 文字まで。`lib/play/opts.ts` の `chimeIn.list`） | NIP-25（文字のリアクション） |
| 伝書鳩 | `pigeon`（オフ・kind fx） | 開いているあいだに返信・メンション・引用（通知）と DM（`dm/store.ts` の新着の音と同じ条件）が届くと、`playFx({ kind: "pigeon" })`。6 秒に 1 回まで。粒の種類 `pigeon` を `fx/particles.ts` に足した（片方の端から反対の端の外まで、弧を描いて飛ぶ。ユニットテストつき） | — |
| Zap の着信音と振動 | `zapChime`（オン） | 受け取った Zap（通知の `push`）の額で 3 段階：1,000 sats 未満は 3 回・1 万未満は 7 回・それより上は 9 回のビリビリ（`feedback.zap`）と Zap の音、いちばん上はコインの音も。おやすみ時間は鳴らさない。オンのあいだは、いつもの通知の音を重ねない | — |
| 今日の焚き火 | `dailyFire`（オン） | `/daily-fire`（メニューの「遊び場」。`lib/play/screens.ts`）。端末内の統計（`localStats`）のその日の数を 1 枚のカードに。前の日へ 7 日まで。iPhone・Android は夜（初期 21 時）にローカル通知（`lib/play/dailyFire.ts`。押すと `/daily-fire`）。細かい設定で「夜に端末の通知で知らせる」と時を選べる | — |
| 割り勘 Zap | `splitZap`（オフ） | Zap の画面の「割り勘で送る」（ウォレットあり・名前を出さない Zap でないとき。`zap/SplitZapLink.tsx`）→ `/zap-split`。合計の額・ひとこと・フォローから 4 人まで足す・重み 1〜5。分け方は `splitSats`（だれも 1 sats 未満にならない・足すと合計）。送る前に Alert で「だれにいくら」を出し、`sendZap` を 1 人ずつ順に呼ぶ（1 人目はもとの投稿への Zap）。払えた分だけ数え、払えなかった人を知らせて画面を閉じない | NIP-57 |
| 投げ銭の瓶 | `zapJar`（オフ） | プロフィールのカード（`profile/play/zapJar.tsx`）。自分のプロフィールで「瓶を置く」→ `/jar-new`（題・目標の額・締め切り・ひとこと）。瓶への Zap は今の Zap の画面（`/zap?event=<瓶>`）。集まった額は受領を `readZapReceipt`・`isOwnZapProvider` で確かめ、同じ Zap リクエストは 1 回（`sumGoalZaps`）。「瓶をしまう」は NIP-09 の削除依頼（リレーによっては残る、と書いた）。データは `nostr/zapJar.ts` | NIP-75（kind 9041。amount はミリ sats、relays、closed_at、summary） |

つなぎ込んだ場所（少ない行で）：`nostr/alerts.ts` の `push`（`liveAlertFx`）と `dropPending`、`nostr/dm/store.ts` の新着の音、`nostr/stats.ts` の kind 7（`rapid`・`mine[].n`）、
`nostr/actions.ts` の `reactTo`（4 つ目の引数 `extraTags`。連打の回数も先に足す・取り消しで引く）、`note/NoteRow.tsx`（炎の段階・`ZapBubbles`・札の ×N）、
`note/noteMenu.tsx`（合いの手・連打の入り口）、`app/zap.tsx`（割り勘の入り口）、`nostr/Services.tsx`（夜の知らせを頼み直す）、`lib/localNotify.ts`（`opts.path`・`opts.ask`）、
`nostr/push.ts`（`/daily-fire` を開いてよい行き先に）、`nostr/forgetAccount.ts`（最後のログアウトで夜の知らせを取り消す）、`nostr/signers.ts`（`WRITTEN_KINDS` に 9041）。

## 決めたこと

- 燃える投稿の段階：前からの「のろし中」（3 時間で 10 件）をそのまま 2 段目にし、下にくすぶり中（5 件）、上に大炎上（30 件）・天まで届く（100 件）。大きな火は 24 時間まで残す
- リアクションの雨・伝書鳩は「演出」（kind fx）にした（「演出オフ」で止まる）。Zap の着信音は演出でなく機能（音と震えなので、演出オフでも返す）
- 合いの手は文字をそのまま送る（訳さない）。英語の画面でも、はじめの並びは日本語（設定で変えられる）
- 連打の入り口は「⋯」→「そのほか」（＋ のダブルタップは、ピッカーを開く 1 回目の押しと見分ける待ちが要り、＋ の手ざわりが変わるのでやめた）。送るのは「よく使う」の先頭だけ
- 今日の焚き火の夜の知らせ：機能は初期オンだが、アプリを開いただけでは通知の許可を聞かない。もう許されているとき（リマインダーなどで許した）だけ次の 1 回を頼む。許可を聞くのは、細かい設定で「夜に知らせる」を入れた・時を選んだとき。知らせの文にその日の数は載せない（頼むときにはまだ数が決まっていない）
- 割り勘 Zap は、つないだウォレット（NWC）があるときだけ（ウォレットなしの請求書を何人ぶんも渡すのはわかりにくいため）。名前を出さない Zap とは組み合わせない
- 投げ銭の瓶の Zap の受領は、瓶を置いた人の Lightning アドレスのサーバーが書いたものだけ数える（サーバーに聞けないときは通す。`isOwnZapProvider` と同じ）。瓶を読むのは、その人の、締め切っていない、いちばん新しい 1 つだけ。10 分おぼえる

## 入れなかったもの・途中のもの

- なし（10 個とも入れた）。Zap スワイプ（roadmap にあるが、今回の依頼の 10 個に入っていない）は作っていない
- 投げ銭の瓶への Zap の受領は、ふだん読むリレーから読む（瓶の relays タグのリレーには自動でつながない。10-75 章の決まり）。瓶の relays にだけある受領は数えない
- 投げ銭の瓶は、投稿に瓶を付ける（投稿の zap ゴールの参照）形は作っていない（プロフィールのカードだけ）

## 同じ不具合を作らないための決まり（CLAUDE.md に書く分）

- 届いた通知の演出（雨・鳩・Zap の音）は `lib/play/liveFx.ts` の `liveAlertFx`・`sendPigeon` だけから出す。呼ぶのは、署名を確かめたあと・開いたあとに届いた・出さない通知でないものだけ（`alerts.ts` の `push`、`dm/store.ts` の新着の音の条件の中）。続けて出さない間（`RAIN_GAP_MS`・`PIGEON_GAP_MS`）を短くしない
- 一覧の行の炎の段階は `useHeat`（数そのものを見ない。段階が変わったときだけ描き直す）。行に動く炎を置かない
- kind 7 の独自タグ `noroshi-count` を読むのは `reactMath.ts` の `rapidCount` だけ（1〜100 の数字だけ）。数えるのは回数だけで、名前・順位には使わない。自分の連打の回数は `reactTo` が先に足し（`mine[label].n`）、`unreact` が引く
- 人の Zap の額を名前と一緒に出すもの（吹き出し・瓶）は、受領の署名（`genuineGate`）・`readZapReceipt`・`isOwnZapProvider`（開発リレーのほか）を通す。同じ Zap リクエストは 1 回だけ数える
- ローカル通知を、アプリを開いただけで頼むときは `scheduleLocalNotice(…, { ask: false })`（許可を聞かない）。押したら開く画面は `opts.path` と、`push.ts` の `listenForTaps` の行き先の一覧の両方に足す
- お金を分けて送るもの（割り勘）は、払い方を作り直さず `sendZap` を順に呼び、送る前に「だれにいくら」を確かめる。払えた分だけ数える

## 実機で確かめてほしいこと

- iPhone・Android で、炎の段階の札・左の線が崩れずに出るか（`experimental_backgroundImage` のうすい地）
- リアクションの雨・伝書鳩の粒がなめらかか（確かめたのは Web 版だけ）。🕊️ の向き（飛ぶ向きと顔の向きが逆に見えることがある）
- Zap の着信の 3 段階の震え（3・7・9 回）とコインの音が、うるさすぎないか
- 今日の焚き火の夜の知らせ：細かい設定で「夜に知らせる」を入れ直すと許可を聞かれ、決めた時に通知が出て、押すと「今日の焚き火」が開くか
- 割り勘 Zap：Clave などのリモート署名では、人数分の署名の確認が出る
- 投げ銭の瓶が、ほかのクライアント（Amethyst など、NIP-75 に対応したもの）で Zap ゴールとして見えるか

## 確かめたこと

- `npm run typecheck`・`npm run lint`・`npm run check:i18n`（0 件）・`npm run test:unit`（142 件。足したのは `tests/unit/reactMath.test.ts` の 11 件と、`particles.test.ts` の伝書鳩 1 件）・`npm run check:native`
  （1 回だけ、ほかの作業者の e2e で機械が混んでいたとき `src/lib/hashtagHistory.ts` の正規表現が 72ms で落ちた。触っていないファイルで、`node scripts/regex-check.mjs` を流し直すと通った）
- `npm run e2e -- --only='反応・'`（足した 10 件。どれも通った）。どの確認にも、機能がオフのときに出ない・前の形に戻ることの確かめを入れた（燃える投稿・雨・吹き出し・連打・着信音・焚き火）
- 触った画面に近い確認：`--only='スタンプ|Zap|いいね|リアクション|のろし中|通知|プロフィールの名刺|演出|手ざわり|DM：|反応・'`（105 件）。1 件（自分の吹き出しの確認が、名前の届く前に読んでいた）を直して、流し直して通した
- 画面は `SHOT=…` で撮って見た（今日の焚き火・割り勘 Zap・瓶・連打のシート・燃える投稿）
