# draw2（描く遊び：ドット絵・手描きアイコン・署名・写真フレーム・投稿カード）

前の作業者が途中（投稿カードの画面の手前）で止まったものを引き継いで仕上げた。ライブラリ・ネイティブの部品は足していない。
独自の kind・タグは使っていない（どれもふつうの画像の添付・imeta・kind 0 の picture）。

## 入れたもの

| 機能 | フラグの id・初期値 | 入り口 | 形 |
| --- | --- | --- | --- |
| ドット絵 | `pixelArt`・オン | 投稿画面の道具「ドット絵」（`components/compose/DrawPlayTools.tsx`） | 16×16・32×32、色 15＋地（白・黒・透明）、ペン・消しゴム・バケツ・ひとつ戻す・全部消す。512px 四方の色の表つき PNG（`lib/pngEncode.ts`、無圧縮の deflate＋CRC32＋Adler32）を添付、alt「ドット絵」。描きかけはアカウントごとに端末へ（`draw/pixel/pixelDraft.ts`） |
| 手描きアイコン | `drawAvatar`・オン | プロフィールの編集 →「アイコンを変える」→「描いて作る」 | 落書きの紙（`DrawPad` の target `avatar`、正方形・紙の色つき）→ 512px の PNG を、選んだ写真と同じ道筋（`uploadMedia`）で置いて picture の欄へ。保存は「署名して保存」 |
| 署名 | `signature`・オフ | 設定 →「遊び機能」→ 署名の細かい設定（`settings/play/signature.tsx`） | 横長の透明な紙（target `signature`、600px）→ 置いて URL をアカウントごとに端末へ（`lib/signature.ts`、リレーには出さない）。投稿のとき `compose/play/signature.ts`（ambient）が本文の最後に URL と NIP-92 の imeta（alt「署名」）を足す（`lib/signatureText.ts`） |
| 写真フレームとステッカー | `photoFrame`・オフ | 投稿画面の道具「写真をかざる」（新しい写真か、もう添付した写真） | 枠 5 つ（なし・白ふち・フィルム・手描き・ポップ。SVG の path、`draw/frame/frames.ts`）、ステッカー（絵文字・のろしスタンプ・自分のスタンプ）を置く・動かす・大きさ・消す。iPhone・Android は SVG の `toDataURL`、Web は canvas（`exportFrame(.web).ts`）で 1 枚の PNG |
| 投稿を画像にして共有 | `noteCard`・オン | 投稿の「⋯」→「共有・コピー」→「画像にして共有」（kind 1 だけ）→ `app/note-card.tsx` | 名前・日時・本文・Noroshi の印の白いカード（`draw/shareCard.ts`、土台は `noteCard.ts`、本文は 10 行で切る）。`useNote` の確かめた本物だけ。Web は保存（ダウンロード）・ファイルの共有ができるブラウザは共有も、iPhone は共有シート（`lib/imageOut.ts`）、どれも画像のコピー |

- 投稿画面の道具の段は、375 の幅では送るボタンがはみ出すので、入らない幅（`rowFits`：390 の幅で 1 つまで）では「ドット絵」「写真をかざる」を設定の札の段（横にすべらせる）に札で出す。compose.tsx には `DrawPlayTools` を 2 か所（`place="row"`・`place="chips"`）に置き、出さないほうは何も描かない

## 入れなかったもの・途中のもの（わけ）

- 署名の絵は、本文の最後の「文の後ろ」に付ける。添付の写真・動画の URL は投稿画面がそのあとに足すので、写真つきの投稿では写真の URL が署名より後ろになる（投稿画面の組み立てを大きく変えないため）
- 署名は、返信・コミュニティ・書き直しと、連投に分けられる長さ（300 文字をこえる）の投稿には付けない（分けると最後の投稿に付くため）。予約の投稿には付く
- Android の「画像にして共有」は、共有シートに画像を渡せない（React Native の Share は文だけ）ので、画像のコピーだけ
- 写真フレームの描きかけは残さない（写真を選び直すのが前提のため）
- 写真フレームで、CORS で読めないスタンプの画像は置けない（知らせを出す）。自分で選んだ写真は使える

## 同じ不具合を作らないための決まり（CLAUDE.md に書く分）

- アプリの中で作った絵（ドット絵など）のはじめの説明は `PickedMedia.alt` で渡す（添付が `alt` に写す。本人が書き直せる）
- PNG を自分で組み立てるのは `lib/pngEncode.ts` だけ（色の表つき・無圧縮の deflate）。広げるときは 1 マスを整数倍に（ぼやけない）
- 投稿画面の道具の段に丸いボタンを足すときは、375 の幅で送るボタンがはみ出さないかを見る（文字を打って文字数の輪が出た状態で）。入らない幅では設定の札の段に回す（`DrawPlayTools` の `rowFits`）
- 署名・カードなど、投稿や画面に人の絵を出すものは `isMediaUrl` を通した URL だけ。保存した値は `cleanSignature` で形を確かめる
- 「画像にして共有」の画像を作る元は `useNote`（署名を確かめた本物）だけ。保存するファイルの名前は `shareCardFileName`（16 進数の頭だけ。道を通さない）
- 端末に覚えるもの（描きかけのドット絵・署名の URL）は `forgetAccount.ts` の `forgetPixelDraft`・`forgetSignature` で消す
- 自動の確認で、保存（ダウンロード）した画像の点を数えるときは、CSP が data: の fetch を許さないので、ページの中で blob: にしてから `countPixels`

## 実機で確かめてほしいこと

- iPhone・Android：ドット絵の紙を指でなぞって塗れるか（スクロール・はらって閉じるとぶつからないか）、添付した PNG がぼやけていないか
- iPhone・Android：手描きアイコン・署名・写真フレームの書き出し（react-native-svg の `toDataURL`）が、決めた大きさ・透明（署名）で出るか。写真フレームで、写真の上に絵文字・スタンプが重なって書き出されるか
- iPhone：「画像にして共有」で共有シートが出て、写真に保存できるか。Android は「画像をコピー」だけ
- 署名：ほかのクライアント（nostter・Amethyst）で、投稿のたびに画像が 1 枚付いて見えることでよいか
- 375 の幅で、ドット絵が設定の札の段（右のほう）にあることに気づけるか

## 確かめたこと

- `npm run typecheck`・`npm run lint`・`npm run check:i18n`（訳していない文 0・訳のない鍵 0）・`npm run test:unit`（74 件。足したもの：pngEncode・pixelArt・shareCard・signatureText・photoFrame）・`npm run test:doodle`（21 件）・`npm run check:native`
- `npm run e2e -- --only='ドット絵|手描きアイコン|署名（遊び|写真フレーム|画像にして共有'`：足した 5 件すべて通った（オフにすると入り口が出ないことも見る）
- 既存の確認：`--only='落書き|手描きスタンプ|手書き DM|プロフィールの編集|投稿画面|共有できない'`（22 件）すべて通った
