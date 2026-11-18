# scene1：タイムラインの景色

前の作業者が「ホームの見出しの部品と、半減期の部品」の手前で止まった版を引き継いだ。読んでみると部品（`components/scene/SceneHeader.tsx`・`Halving.tsx`）・
画面・確認はほぼできていたので、型チェック・Lint・自動の確認を通し、ブロック高の推しはかりに上限を足して仕上げた。

## 入れたもの（どれも group "scene"・初期オフ）

| 機能 | フラグ | 入り口 | 外部データ |
| --- | --- | --- | --- |
| ブロック高の時刻表示 | `blockTime` | 投稿の時刻（`note/TimeStamp.tsx` → `scene/blockStamp.ts` の `useBlockStamp`）。押すと日時、読み上げは「日時（ブロック #…）」 | mempool.space（`/blocks/tip/height`・`/v1/blocks`） |
| 新ブロックの区切り線 | `blockLines` | ホームの一覧（`NoteList` に `rememberPosition` があるとき）。行の上に「⛏️ ブロック #…」（`scene/BlockLines.tsx`） | 同上 |
| 価格で天気が変わる | `priceWeather` | ホームの見出しの右（`scene/SceneHeader.tsx` の `PriceWeather`）。押すと「24 時間で +2.1%」の知らせ | mempool.space（`/v1/prices`・`/v1/historical-price`） |
| 時間帯で景色が変わる | `timeSky` | ホームの見出しの地（`SceneSky`。`lib/sky.ts` の色をうすく重ねる。押せない・動かない） | なし |
| 半減期カウントダウン | `halving` | メニューの遊び場（`lib/play/screens.ts` → `/halving`）とパソコンの右の列（`HalvingCard`） | mempool.space（`/blocks/tip/height`） |

- 計算は `src/lib/sceneMath.ts`（`blockStampCode`・`recentRun`・`blockLinesFor`・`mergeLines`・`halvingProgress`・`daysUntil`・`dayChangePct`・`pctText`・`btcText`）と
  `chainMath.ts` の `priceWeather`（±1%・±5% が境目）。ユニットテストは `tests/unit/scene1.test.ts`
- `lib/chain.ts`：あとから対応表がほしい人（`blocks`）が来たとき、次のブロックを待たずに 1 回読む（`blocksAsked`）
- 独自の kind・タグ・端末にアカウントごとに覚えるものはない（対応表・価格は前から chain.ts が端末に覚えている）

## 決めたこと

- **ブロック高の推しはかりは、対応表のはしから 7 日まで**（`MAX_GUESS_SEC`）。それより離れた投稿・端末に覚えた古い表しかないときの最近の投稿は、ふつうの時刻を出す
  （10 分に 1 ブロックの数え方は 1 年で数千ブロックずれるため）。昔の投稿のために行ごとの問い合わせ（`ensureAnchorNear`）はしない
- 行ごとの読み方：時刻の部品は置き場から数を 1 つ（高さ × 2 ＋ 約）だけ受け取る。同じ高さなら描き直さない。1 分ごとの時計は使わない
- 区切り線は「抜けのない最近のブロック」（`recentRun`）にだけ引き、続いたブロックは 1 本にまとめる。どの行よりも古いブロックには引かない。
  読んでいるあいだは、見えている行とその上の線を変えない（先頭に戻ったあとの決め直しでそろえる）。一覧の行の数は変えない（行の上に付ける）
- 天気の文は変わり方を言うだけ（売り買いの言葉を書かない。確認でも見る）
- 半減期の目安の日数は 10 分に 1 ブロックで数え、「目安」「実際は前後します」と書く

## 入れなかったもの・途中のもの

- ブロック高の時刻表示の見張り（ブロックの一覧を読む）は、`NoteList` のある画面だけ。`NoteList` を使わない画面の時刻は、端末に覚えた対応表で出す（なければふつうの時刻）

## 同じ不具合を作らないための決まり（CLAUDE.md に書く分）

- 投稿の時刻の部品（`TimeStamp`）に、行ごとの問い合わせ・1 分ごとの時計を足さない。ブロック高は `useBlockStamp`（置き場から数を 1 つ）
- 区切り線のような「行の上に付けるもの」は、行の id → 中身の置き場に入れ、行ごとの小さな部品が自分の分だけを読む。読んでいるあいだは見えている行とその上を変えない（`mergeLines` の locked）
- 推しはかりの数を出すときは、ずれが大きくなる範囲（`MAX_GUESS_SEC`）では出さない

## 実機で確かめてほしいこと

- iPhone・Android で、見出しの空の色（`experimental_backgroundImage` のグラデーション）が出るか、文字が読めるか（確かめたのは Web 版だけ）
- 時刻の代わりの「約 #976,289」が、小さな iPhone の投稿の行で切れないか（Web の 375 の幅では収まった）
- 区切り線が、スクロール中に位置をずらさないか（Web では見えている行の位置が 1.5px 以内）
- 価格の天気の絵（☀️🌤️☁️🌧️⛈️）と境目（±1%・±5%）が好みに合うか
- 公開の mempool.space で値が出るか（作業環境からはつながらず、まねで確かめた）

## 確かめたこと

- `npm run typecheck`・`npm run lint`・`npm run check:i18n`（0 件）・`npm run test:unit`（61 件）・`npm run check:native`
- `npm run e2e -- --only='景色|ホームの上|新しいのろし|外部データ|半減期|右の列'`（9 件）、`--only='読んでいた位置|時刻'`（12 件）。どれも通った
- 区切り線の確認は、読んでいるあいだの線を止める処理を外すと失敗することを確かめた
- `npm run soak -- --minutes=2`（機能オフ）：増え続けるものなし（忙しさ 8%、部品 1,340〜1,460）
