# receipts：DM（NIP-17）の「既読」と「入力中…」

1 対 1 の DM で、相手が読んだら自分の最後のメッセージの下に「既読」（LINE のように小さく）、相手が打っているあいだ会話のいちばん下に「入力中…」（点が動く吹き出し）を出す。
**はじめからオン**（本人の選択）。設定 →「DM の既読と入力中」で、「既読を送る・見る」「入力中を送る・見る」をそれぞれ切れる。グループ DM は今回なし（「既読 N」も入れていない）。
ライブラリ・ネイティブの部品は足していない（EAS Update で届く）。

## 入れたもの

| もの | どこ |
| --- | --- |
| 既読を送る（会話が見えているあいだに、相手の新しいメッセージが見えたら） | `src/nostr/dm/receipts.ts` の `useSendReadReceipts`・`noteSeen`（会話の画面 `app/dm/[pubkey].tsx` から） |
| 入力中を送る（打っているあいだ） | `receipts.ts` の `noteTyping`・`stopTyping`（会話の画面の `Composer` の `changeText`・`clear`） |
| 受け取る（DM の置き場に入れず、ここに渡す） | `src/nostr/dm/store.ts` の `decryptOne`（kind 2781 → `receiveRead`、kind 2782 → `receiveTyping`） |
| 対応の印を付ける・覚える | `store.ts` の `buildRumor`（1 対 1 の DM の rumor に `myCapsTag()`）・`decryptOne`（相手の 1 対 1 の DM から `noteReceiptSupport`） |
| 「既読」の表示 | 会話の画面の `DeliveryMark`（`useReadByPeer`。いちばん新しい自分のメッセージの「送信済み」が「既読」に替わる。testID `dm-read`） |
| 「入力中…」の吹き出し | `src/components/dm/TypingBubble.tsx`（一覧の `ListHeaderComponent`＝さかさまの一覧のいちばん下。testID `dm-typing`）・点は `TypingDots.tsx`（iPhone・Android は React Native の Animated・useNativeDriver）/ `TypingDots.web.tsx`（CSS） |
| 設定 | `src/components/settings/DmReceiptSettings.tsx`、`app/settings.tsx` のまとまり `dm`（通知のまとまり。右に「オン・一部オン・オフ」）、`SettingsSearch.tsx` の `SETTING_KEYWORDS`・`_EN` |
| 設定の値 | `src/lib/prefs.ts` の `readReceipts`・`typingIndicator`（はじめは true。知らない値は merge で初期値に） |
| 計算だけ | `src/nostr/dm/receiptMath.ts`（ユニットテスト `tests/unit/dmReceipts.test.ts`、11 件） |
| 通知サーバー | `server/src/format.js`（外の封筒の k が 2781・2782 なら「新しい DM」と知らせない）、`server/test/format.test.js` に 1 件 |
| 英語の辞書 | `src/i18n/en/dmReceipts.ts`（ほかの作業者とぶつからないよう、新しいファイルにした） |
| 自動の確認 | `scripts/e2e/run.mjs` の「DM の既読と入力中：…」2 件（「DM：吹き出しを左へはらうと返信」の前に入れた。末尾ではない） |

## 独自の kind とタグ

`src/nostr/customEvents.ts`（`CUSTOM_KINDS.dmRead`・`dmTyping`、`DM_TAGS.receipts`）と `docs/custom-events.md` に書いた。

| もの | 形 | 送り方 |
| --- | --- | --- |
| kind **2781**（既読） | rumor：本文なし、`["p", 相手]`・`["e", 最後に読んだ相手のメッセージの rumor の id]`・`["alt", …]` | 相手にだけ封をして（足あとと同じ `sendFootprint` → `deliver` の `selfCopy: false`）相手の DM 用リレーへ。外の封筒に `["k","2781"]` と 3 日の `expiration` |
| kind **2782**（入力中） | rumor：本文なし、`["p", 相手]`・`["alt", …]` | 同じ。外の封筒に `["k","2782"]` と 1 分の `expiration` |
| `noroshi-receipts` | `["noroshi-receipts", "read", "typing"]`（オンのものだけ。`"1"` は両方として読む） | Noroshi の 1 対 1 の DM の rumor（kind 14・15）に付ける。どちらもオフなら付けない |

番号は、ほかの作業者が 2774 から順に使うことを考えて、少し離した 2781・2782 にした（まとめるときにぶつかったら、`customEvents.ts`・`server/src/format.js` の `DM_READ_KIND`・`DM_TYPING_KIND`・`docs/custom-events.md` の 3 か所を直す。ユニットテストが食い違いを落とす）。

## 決めたこと

- **送る相手**：相手のいちばん新しい 1 対 1 のメッセージ（kind 14・15。リアクションは数えない）に印があり、その機能（read / typing）が入っているときだけ。古いメッセージを開き直しても、いちばん新しいものの印で決める（`nextSupport`）
- **送るとき**：設定がオンで、署名の確認が出ないとき（`signsWithoutAsking`：秘密鍵・取り出したアプリ内保存の鍵）だけ。リモート署名・ブラウザ拡張は送らない（受け取ったものは見せる）。ミュートした人・自分宛ての会話・グループには送らない
- **知らない人からのリクエスト**：既読は送らない（会話の画面の `warm`＝「自分から送ったことがある、または知らない人とわかっていない」のときだけ。`prepareDm` と同じ考え）。入力中は、打っているあいだ＝返事をするときなので分けていない
- **既読の回数**：いちばん新しい相手のメッセージの id だけを、3 秒に 1 回まで。同じ id は 2 度送らない（送った id はアカウントごとに端末に覚える）。届かなかったときは覚えず、次に新しいメッセージが見えた・会話を開き直したときに送り直す
- **入力中の回数**：文を打っているあいだ 5 秒に 1 回まで。空の文では送らない。送信したら（`clear`）間をリセットし、次に打ちはじめたらすぐ知らせる。編集しているあいだは送らない。止まったことは送らない（受け取った側が 7 秒で消す）
- **受け取った入力中**：rumor の時刻がいまから 20 秒以内（先の時刻も 20 秒まで）のものだけを 7 秒出す。相手のメッセージが届いたら、その前の入力中は消す
- **既読の位置**：届いた e が指す自分のメッセージの時刻（この端末で知らなければ既読の rumor の時刻。先の時刻にはしない）。進むだけで戻らない。「既読」は、いちばん新しい自分のメッセージがその位置までに入っているときに出す
- **見る側のオフ**：「既読を送る・見る」をオフにすると、送らず・印から外し・届いた既読も捨てる（LINE の考え方）。入力中も同じ

## 同じ不具合を作らないための決まり

- 既読・入力中は DM の置き場に入れない（`decryptOne` で渡して null を返す。足あとと同じ）。なので吹き出し・未読の数・新着の音・一覧の最後の行に数えない。`isQuiet` には届かない形にしてある（`DmMessage` にならない）。DM の置き場に入れる形に変えるときは、`isQuiet` に足す
- 差出人は、封（seal）の署名で確かめた `rumor.pubkey` だけを信じる。p タグに自分がいないもの・ミュートした人のもの・自分のものは捨てる
- 読むのは `receiptMath.ts` の `readCaps`・`readTarget`・`typingIsFresh` だけ（形と長さを確かめる）。計算を変えるときは `tests/unit/dmReceipts.test.ts` から
- 入力中の置き場（`useReceipts` の `typing`）を読むのは `TypingBubble` だけ、既読（`readBy`）を読むのは `DeliveryMark`（いちばん新しい自分のメッセージと、送っている途中のものにしか置かれない）だけ。会話の画面全体・吹き出しの一覧に読ませない（10-79 章）
- 点の動きは、iPhone・Android は React Native の Animated（useNativeDriver、easing なしの区切り）、Web は CSS。Reanimated にしない。出ているあいだだけ動き、視差効果を減らすがオンなら止める
- 端末に覚えるもの（`noroshi.dm.receipts.<公開鍵>`：既読の位置・対応しているか・送った既読、300 人まで）は `forgetAccount.ts` の `forgetReceipts` で消す。DM を読みはじめるとき（`startDmSync`）に `loadReceipts` で読む
- 通知サーバーの `QUIET_WRAP_KINDS` と、アプリの kind をそろえる（`tests/unit/dmReceipts.test.ts` が確かめる）
- 自動の確認で送ったことを見るときは、秘密鍵でログインする（`loginWithNsec`）。ページを開き直すと鍵が消えるので、`goInApp` で画面を移る。ブラウザ拡張のログイン（`open`）では送らない

## 確かめたこと

`npm run typecheck`・`npm run lint`・`npm run check:i18n`（0 件）・`npm run check:native`・`npm run test:unit`（248 件）・`cd server && npm test`（81 件）・
`npm run e2e -- --only=既読と入力中`（2 件）・`npm run e2e -- --no-build --only=DM`。
画面は `SHOT=フォルダ` で `dm-receipts-simple.png`（シンプル）・`dm-receipts-pop.png`（ポップ）を撮って見た。

## 実機で確かめてほしいこと

- iPhone・Android で、「入力中…」の点がなめらかに動くか（確かめたのは Web 版だけ）。会話のいちばん下に出て、キーボードを出しても隠れないか
- 「既読」の文字の大きさ・色（アクセントの色・太字）が見やすいか。LINE のように時刻も添えたいか
- 公開リレーで、相手の DM 用リレー（認証の要る auth.nostr1.com など）に既読・入力中が届くか。入力中が 5 秒ごとに届いて、相手の画面で途切れずに出続けるか（遅いリレーだと 7 秒で一度消えることがある）
- Clave・ブラウザ拡張でログインしていると自分からは送らない。それでよいか（相手からは見える）
- 通知サーバー（ntfy）：既読・入力中で「新しい DM」が鳴らないか（k タグで止めている）
- 相手の Noroshi が古い版（印を付けない版）のあいだは、どちらの画面にも出ない
- グループの「既読 N」がほしいか（参加者全員に、読むたびに封筒を送ることになる）
