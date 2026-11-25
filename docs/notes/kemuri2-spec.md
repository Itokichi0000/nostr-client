# Kemuri 2（ストーリーの作り直し）の取り決め

本人の決定（2026-11-25）：
- みんなに上げた Kemuri には、だれでも読める**公開のコメントとリアクション**を付けられる（ほかのアプリでも読める Nostr の決まりの形）。上げる人は「コメントを自分にだけ」にも切り替えられる（そのときは今までどおり DM で本人にだけ届く）。親しい友達・選んだ人だけの Kemuri は、今までどおり本人にだけ届く（公開しない）
- 足すもの：ステッカー（投票・質問・クイズ・絵文字スライダー・カウントダウン・メンション・リンク）、文字と手描き（書体・色・配置を指で動かす・大きさ・ペンで描く・地のグラデーション）、動画の Kemuri、ハイライトを本機能に（名前つきのまとまり）、そのほか楽しくなるもの（例：「あなたも」ステッカー＝お題をつないで Kemuri を上げる、ハートを押すと弾む演出、反応が流れる演出）
- 機能もデザインも Instagram のストーリーを見習う（ただし名前・ロゴ・絵は使わない。CLAUDE.md の着せ替えは「いつもの」だけ）

## データの形（全員この形に合わせる。docs/custom-events.md と src/nostr/customEvents.ts に書く）

Kemuri の本体は今までどおり（parseStory を通す。kind 20＋t noroshi-story＋expiration）。動画は kind 22（NIP-71 の短い動画）＋同じ t・expiration・imeta（url・m・x・dim・duration）。60 秒まで。

本体に足すタグ（どれも読むのは parseStory だけ。形・長さ・数を確かめ、知らない値は捨てる）：
- `["noroshi-comments", "everyone" | "author"]`：コメントをみんなに見せるか、本人にだけか。ないときは everyone（みんなの Kemuri）。封をした Kemuri はいつも author
- `["noroshi-sticker", <id 8 文字の英数>, <type>, <x 0〜1000>, <y 0〜1000>, <scale 50〜300>, ...値]`（10 個まで）
  - poll：`..., 質問, 選択肢1, 選択肢2[, 選択肢3, 選択肢4]`
  - question：`..., 問いかけ`
  - quiz：`..., 質問, 正解の番号(0〜3), 選択肢1, 選択肢2[, 3, 4]`
  - slider：`..., 絵文字, 問いかけ`
  - countdown：`..., 題, 終わる時刻（unix 秒）`
  - mention：`..., 64 桁の公開鍵`（あわせて `["p", 公開鍵]` も付ける）
  - link：`..., https の URL, 見せる文字`
  - addyours：`..., お題`（「あなたも」。押すとそのお題で Kemuri を作る。作った Kemuri は `["noroshi-addyours", 元の Kemuri の id, お題]`）
- `["noroshi-text", <id>, 文字, x, y, scale, 色(#rrggbb), 書体(rounded|serif|mono|hand), 寄せ(left|center|right), 回転(-180〜180), 地(none|solid|soft)]`（10 個まで、1 つ 200 字まで）
- `["noroshi-ink", <lib/doodleCodec.ts で縮めた線のデータ>]`（1 つ、30KB まで。写真・地の上にペンで描いたもの）
- `["noroshi-bg", ...]`：今の 8 色に加えて、グラデーションの id を足してよい（theme/storyLook.ts に足す）

座標は Kemuri の画面（縦 16:9）の左上を 0、右下を 1000 とした値。

公開のコメント・反応・答え（みんなの Kemuri で noroshi-comments が everyone のとき）：
- コメント：NIP-22 の kind 1111。`["E", Kemuri の id, relay, 上げた人]`・`["K", "20" または "22"]`・`["P", 上げた人]`・`["e", Kemuri の id, relay, 上げた人]`・`["k", "20" または "22"]`・`["p", 上げた人]`。返信への返信は小文字のタグで親のコメントを指す（signNote の commentTags と同じ作り）
- リアクション：kind 7（`["e", id]`・`["p", 上げた人]`・`["k", "20"|"22"]`）。中身は絵文字・スタンプ（今のリアクションと同じ作り）
- ステッカーの答え：kind 1111 に `["noroshi-answer", ステッカーの id, 値]` を足す（値：poll・quiz は選んだ番号、slider は 0〜100、question は本文に答え）。答えはコメントの一覧には出さず、ステッカーの集計にだけ使う。1 人につきいちばん新しいもの
- 「自分にだけ」・封をした Kemuri：コメント・答え・リアクションは、上げた人にだけ封をして送る（今の DM の返事と同じ deliver。中身は上と同じ形の rumor。受け取りは dm/store.ts の decryptOne → stories）。DM の一覧には出さない

人の名前と一緒に出すコメント・答えは verified() を通す。ミュート・安全の設定（useShield("reply")）を通す。消したもの（useDeleted）は出さない。

## ハイライト（本機能に）
- 遊び機能のフラグ storyHighlights を外して、いつも使える機能にする（PLAY_FEATURES から消す。前の設定は無視）
- 名前つきのまとまり：kind 30006（NIP-51 の set）を d=`noroshi-highlight-<乱数>`、`["title", 名前]`、`["image", 表紙の URL]`、中身は e タグ（今の noroshi-highlights 1 つだけの形は、はじめて開いたときに「ハイライト」という名前のまとまりへ移す）
- プロフィールの名刺の下に丸い表紙の列（Instagram と同じ）。押すと Kemuri を見る画面と同じ見た目で順に見る
- 文字・動画の Kemuri も入れられるように（今は写真だけ）

## 決まり
- 新しい kind・タグは customEvents.ts と docs/custom-events.md に書く（npm run test:unit が確かめる）
- 計算（タグの読み書き・集計・座標）は部品を持たないファイル（*Math.ts など）に分け、tests/unit にユニットテストを足す
- 画面の文は t() と src/i18n/en（Kemuri の辞書を足してよい）。色を直書きしない。一覧の行に Reanimated を置かない。動き続けるものは見えているあいだだけ
- Kemuri を見る画面・上げる画面は全画面の Modal 扱い：余白は useWindowInsets（10-110 章）
- iPhone：Button を縦の並びに置くとき・決まった枠の文字の上限・キーボード（10-51・10-113 章）
- 自動の確認（scripts/e2e/run.mjs）の今の Kemuri の確認が探す文・読み上げの名前は、変えたら一緒に直す
