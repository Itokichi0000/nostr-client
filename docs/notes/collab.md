# 共同投稿（Instagram のコラボ投稿のようなもの）

## 入れたもの

- **投稿画面**：「そのほか」の一覧に「いっしょに書いた人」（`compose.tsx` の `options` の `collab`）。押すと `PeoplePicker`（フォローの人から 1〜3 人）。決めたら札「B と共同投稿」と、本文の下に選んだ人の並び（`CollabPanel`）。
  使えるのは kind 1 の投稿だけ（返信・引用・コミュニティ・投票・写真の投稿・書き直しでは一覧に出さない）。予約・連投でも使える（連投は 1 つ目の投稿にだけ付ける）
- **タグ**：投稿（kind 1）に、いっしょに書いた人ごとに `["p", 公開鍵]` と `["noroshi-collab", 公開鍵]`。承認は相手のリポスト（kind 6）にふつうの e・p タグと `["noroshi-collab", "accept"]`
- **通知**：相手の Noroshi では、新しい種類 `collab`（`AlertType`）として「〇〇 があなたを共同投稿に誘っています」＋本文＋「承認する」「断る」。
  承認するとリポスト（accept 付き）を出し、「承認しました。あなたのリポストとして出ています」。断るは確かめのダイアログのあと、端末の中だけで通知から消す（「元に戻す」つき）。
  承認のリポストが自分に届いたときの通知は、確かめた承認なら「が共同投稿を承認しました」
- **表示**：承認した人がいる投稿は、名前の行を「A と [重ねたアイコン] B（ほか N 人）」（`CollabNames`）。スレッドの主役は見出しの下に「[アイコン] B と共同投稿」。
  自分の投稿だけ、まだ承認していない人を「B の承認待ち」で小さく出す。承認のリポストがタイムラインに来たときは、「B がリポスト」の見出しを出さず共同投稿として 1 行（承認した人でないリポストした人だけを見出しに残す）
- フラグなしのふつうの機能（遊び機能ではない）

## ファイル

- `src/nostr/collabTags.ts`：タグの読み書き・承認の判定（部品を持たない。`tests/unit/collab.test.ts`）
- `src/nostr/collab.ts`：承認を集める（`useCollab`・`watchCollab`・`considerCollabAccept`）、承認する・断る（`acceptCollab`・`declineCollab`・`useCollabResponse`・`forgetCollab`）
- `src/components/compose/Collab.tsx`：投稿画面の部品
- `src/components/alerts/CollabAlert.tsx`：通知の「承認する・断る」と、承認のリポストの言葉
- `src/components/note/CollabNames.tsx`：名前の行・承認待ち・スレッドの主役の行
- 直したもの：`compose.tsx`（`build` の返す `doodleTags` を `firstTags` にして、共同投稿のタグも 1 つ目に）、`NoteRow.tsx`（`NameLine` の `collab`・`ListBody`・`FocusCollab`・`RepostedNote`）、
  `alerts.ts`（`collab` の種類・承認のリポストの `collab: "accept"`・断った共同投稿を `alertSilenced` で外す・`EXTRA_SOCIAL` に入れる）、`(tabs)/alerts.tsx`、`DesktopIntegration.tsx`・`constellation.ts`（種類の表）、
  `stats.ts`（`peekStatsQuery`）、`actions.ts`（`repost` に足すタグを渡せる・作ったイベントを返す）、`forgetAccount.ts`、`customEvents.ts`・`docs/custom-events.md`、辞書 `src/i18n/en/collab.ts`

## 決めたこと

- 承認として信じるのは、署名を確かめた（`verified()`）kind 6 で、書いた人が投稿の `noroshi-collab` に書かれた人（作者本人でない）・最初の e が投稿の id・accept の印があるものだけ。投稿の作者の署名も確かめる（`collab.ts` の `check`）
- 投稿の `noroshi-collab` は、p タグもある人だけを読む（p がないと通知が届かず承認しようがない）。3 人まで
- 承認の読み込みは、反応の数の問い合わせ（`stats.ts`）に届いた kind 6 を見せてもらう（`peekStatsQuery`。数は変えない）。反応の数が聞いていない投稿だけ、1.5 秒ためてまとめて `{kinds:[6], "#e", authors: 書かれた人}` を聞く（ふだんのリレーにだけ、`skipVerification`・`dontSaveToCache`）
- 共同投稿のお願いは、知らない人・「フォローしている人だけ」のきまりに従う（`EXTRA_SOCIAL`。知らない人からのばらまきを出さない）。デスクトップの通知は「メンション」の切り替えに従う
- 断った・承認した記録は `noroshi.collab.<自分>`（300 件まで）。ログアウトで消す
- 承認を取り消すのは、そのリポストを消す（いつものリポストの取り消し）。取り消したら名前の行からも外れる（消したリポストは購読に来なくなる。ただし、いま開いている画面の置き場には次に読み込み直すまで残る）

## 独自のタグ

- `noroshi-collab`（`CUSTOM_TAGS.collab`）：kind 1 では値が公開鍵、kind 6 では値が `"accept"`。仕様は `docs/custom-events.md` の「共同投稿」

## 同じ不具合を作らないための決まり（CLAUDE.md に書く分）

- 共同投稿のタグの読み書き・承認の判定は `collabTags.ts` だけ。名前の行に人を並べるのは `useCollab` の `accepted`（確かめた承認）だけ。投稿に書かれた人（invitees）を、承認の前に名前として出さない
- 反応の数の問い合わせに届いたイベントを別の用途で見るときは `peekStatsQuery`（`rideStatsQuery` は、その kind を数えずに受け手に渡すので、数える kind（6・7 など）には使わない）
- `repost(target, extraTags)` は作ったイベントを返す（`runAction` に渡すときは `async () => { await repost(e); }`）
- 通知の種類を足したので、10-55 の決まりどおり `BADGE`・動詞・`DesktopIntegration` の `LABEL`・`PREF`・`constellation.ts` の重みに `collab` がある
- 自動の確認：`npm run e2e -- --only=共同投稿`（2 件）

## 実機で確かめてほしいこと

- iPhone で、名前の行「A と [アイコン] B」が 375 の幅で切れずに読めるか（長い名前はそれぞれ「…」で切る）。重ねたアイコンのふちが着せ替えで見えるか
- 承認のリポストがほかのクライアント（Amethyst・nostter など）でふつうのリポストとして見えるか、承認した人のフォロワーに届くか
- 通知サーバー（ntfy）では、共同投稿のお願いは「メンション」として届く（中身を見分けていない）。それでよいか
- 承認した人が承認を取り消した（リポストを消した）とき、すぐに名前を外してほしいか（いまは開き直すまで残る）
- 共同投稿のお願いを、知らない人からは受け取らない（安全の設定に従う）。フォローしていない人とも共同投稿したいか

## 確かめたこと

- `npm run typecheck`・`npm run lint`・`npm run check:i18n`（0 件）・`npm run check:native`（通った）・`npm run test:unit`（243 件、足したのは `collab.test.ts` の 6 件）
- `E2E_PORT_OFFSET=400 TMPDIR=/tmp/n400 npm run e2e -- --only=共同投稿`：2 件とも通った（偽の署名の承認・書かれていない人の承認では並べない、を含む）
- 撮った画面：`collab-compose.png`・`collab-home.png`・`collab-thread.png`・`collab-alerts.png`（ポップの着せ替え、390 の幅）
