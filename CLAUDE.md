# Nostr iPhoneクライアント 指示書（Claude Code向け）

更新日：2026-10-19 / 作成者：ましゅ〜（Matthew）

このファイル1つに、企画・仕様・デザイン・作業ルール・画面の見本（付録A）をすべてまとめています。リポジトリ直下に `CLAUDE.md` として置くか、このまま読み込んで作業を始めてください。

---

## 0. Claude Codeへの作業ルール（最初に読む）

- 5章のフェーズ順に実装する。1フェーズ終わるごとに、実装内容と実機での確認手順を報告して止まる
- 着手前に、そのフェーズの実装計画（ファイル構成、追加ライブラリ）を提示し、承認を得てから書く
- ライブラリを追加するときは理由を説明し、メンテナンスが続いているオープンソースを優先する。無料で使えるUIライブラリ・アイコン・フォント（GitHub公開のものなど）は積極的に使い、採用したものはREADMEにライセンスとあわせて記録する
- 4章のセキュリティルールを必ず守る（nsec・NWC接続文字列を記録しない、暗号処理を自前実装しない）
- Nostrの処理はNDK Mobileを使い、プロトコルを独自実装しない。迷ったらNIPs原文（https://github.com/nostr-protocol/nips）を確認する
- 開発時は公開リレーに投稿しすぎないよう、テスト用のリレー（ローカルリレー等）を使える設定にする
- 通知サーバーは同じリポジトリの `server/` フォルダに分け、アプリとは別に起動・テストできるようにする。通知用の鍵や設定値は `.env` で管理し、Gitに入れない
- 型エラーとLintエラーがない状態で各フェーズを終える
- 見た目は 10-3 章に合わせる（7章と付録Aは 2026-10-20 に置き換えた）。各フェーズの終わりに画面のスクリーンショットを撮って確かめてから報告する
- 【要確認】と書いた箇所は仮の値で進め、フェーズ報告のたびに一覧で示す

---

## 1. 概要とコンセプト

自分専用のNostrクライアントをiPhoneアプリとして作り、TestFlightで自分のiPhoneに入れて毎日使う。目的は「見たいものだけを、自分好みの見た目と操作感で見る」こと。最初はApp Store公開を目指さない。

- 利用者：自分1人（将来、周りの仲間に配る可能性はある）
- 成功の基準：普段のNostrの閲覧・投稿・DM・Zapが、既存クライアントを開かずにこのアプリだけで済む
- 見た目：本人の個人サイト「Sats-OS」と同じスタイル。「Sats-OSの中で動くnostrアプリ」として見せる

## 2. 前提と要確認事項

前提（決定済み）：

- React Native（Expo）＋TypeScriptで作る（本人の自作ウォレットと同じ技術・同じTestFlight配布にそろえる）
- MacBookで開発し、EAS BuildでビルドしてTestFlightで配布する
- 秘密鍵はできるだけアプリに持たせない（4章）
- 見た目は個人サイト（Sats-OS）と同じスタイルにそろえる（7章）

【要確認】（決まるまでは仮の値で進める）：

- 「自分専用」にする一番の理由（見たい人だけのフィード、キーワードフィルタ、日本語リレー中心など）→ フェーズ5の中身が決まる
- 鍵の持ち方：Clave（NIP-46）に任せるか、アプリ内のKeychainに保存するか → 両方実装し、初期値はリモート署名
- Apple Developer Program（年額有料、TestFlightに必要）の登録状況
  → 2026-10-20 時点：TestFlight は使わず、自分の iPhone に直接入れて使っている
- アプリ名 → **Noroshi（のろし）に決定**（2026-10-20）。狼煙のように、リレーが投稿を丘から丘へ運ぶ。アイコンは `assets/icon/`
- 通知サーバーの置き場所（自宅のWindowsデスクトップで常時起動、または小さなVPSなど）

## 3. 技術スタック

Nostr部分はNDK Mobileに任せ、プロトコルを自前実装しない。NDK MobileはReact Native/Expo向けのNDKで、複数の署名方式、SQLiteキャッシュ、自動再接続、Reactフックを備える。

| 項目 | 採用 | 理由・メモ |
| --- | --- | --- |
| フレームワーク | Expo（React Native）+ TypeScript | 自作ウォレットと統一 |
| 画面遷移 | Expo Router | ファイルベースのタブ・モーダル |
| Nostr | @nostr-dev-kit/ndk-mobile | 署名、キャッシュ、購読管理、NIP-65アウトボックス |
| 鍵の保存 | expo-secure-store + expo-local-authentication | iOS Keychain + Face ID |
| リモート署名 | NIP-46（NDKの署名機能） | Clave等の署名アプリと連携 |
| Zap | NIP-57 + NIP-47（Nostr Wallet Connect） | 手持ちウォレットから支払い |
| 通知（アプリ側） | expo-notifications | Expo Pushトークンの取得と受信 |
| 通知サーバー | Node.js + NDK（`server/`） | リレーを購読してExpo Push Service経由でAPNsへ |
| スタイル | NativeWind（Tailwind）＋テーマ定義 | 7章のトークンをテーマに集約 |
| フォント | Jacquard 12、DotGothic16（Google Fonts、OFL） | expo-fontで読み込む |
| タイムライン描画 | @shopify/flash-list | 長いリストを軽く表示 |
| 画像 | expo-image | キャッシュ付き表示 |
| 触覚 | expo-haptics | Zap送信時など |
| ビルド・配布 | EAS Build + TestFlight | |

構成のイメージ：

```
┌─ iPhoneアプリ（Expo + TypeScript）──────────────┐
│  画面（Expo Router + NativeWind）               │
│        ↓                                        │
│  NDK Mobile（購読・署名・Zap）  ──→ Nostrリレー群 │
│        ↓              ↓         ──→ Clave（NIP-46で署名だけ返す）
│  SQLiteキャッシュ   Keychain     ──→ NWCウォレット（Zapの支払い）
│                   （方式3のみ）                  │
└─────────────────────────────────────────────────┘

通知： Nostrリレー群 → 通知サーバー（server/）→ Expo Push Service → APNs → iPhone
```

同じ構成（Expo、Expo Router、NativeWind、NDK Mobile、expo-secure-store）で作られたオープンソースのNostrアプリ「Klk」（https://github.com/espetro/klk）があり、参考にできる。

## 4. 鍵管理とセキュリティ

推奨はNIP-46で署名を外部アプリに任せ、このアプリには秘密鍵（nsec）を一切持たせない方式。iPhone向けにはClaveというNIP-46署名アプリがあり、鍵はiPhoneのKeychainに置かれ、連携アプリには署名だけが返る。

ログイン方式は3つ用意する。

1. 読み取り専用：npubだけ入力。閲覧のみで、開発初期はこれで動かす
2. リモート署名（推奨）：`bunker://` または `nostrconnect://` でClave等と接続
3. アプリ内保存：nsecをexpo-secure-store（Keychain）に保存し、署名のたびにFace IDで確認

必須ルール：

- nsecやNWC接続文字列を、ログ出力・AsyncStorage・ソースコード・Gitに入れない
- 署名と暗号処理はNDKに任せ、自前で実装しない
- 新しい鍵の生成は NDK（`NDKPrivateKeySigner.generate()`）に任せる。作った nsec は画面に出して控えてもらうだけで、保存は 3 と同じ扱い（2026-10-21 本人の依頼「新しいアカウントを作れるように」で、「作らない」から変えた）
- Web 版で nsec を残すときは、パスワードで暗号化した形（NIP-49 ncryptsec、NDK の `encryptToNcryptsec`）だけを保存する。暗号化していない nsec は保存しない

## 5. 機能要件（フェーズ別）

5フェーズに分け、各フェーズが終わるごとに実機（TestFlight）で使って確認してから次へ進む。

| フェーズ | 内容 | 完了条件 |
| --- | --- | --- |
| 1. 読む | npubで読み取り専用ログイン、フォロー（kind 3）のタイムライン、プロフィール（kind 0）、スレッド表示、画像表示、リレー設定（NIP-65）。7章のテーマ・フォント・メニューバー・下部メニューもここで作る | 自分のフォローTLを快適にスクロールできる |
| 2. 書く | 署名方式の接続（4章）、投稿（kind 1）、返信、リアクション（kind 7）、リポスト（kind 6）、メンション（nostr: URI） | 日常の投稿・返信がこのアプリで済む |
| 3. DMと通知 | DM（NIP-17）の送受信、通知タブ、通知サーバーによるプッシュ通知（いいね・返信・メンション・リポスト・Zap・DM）。詳細は5-2章 | アプリを閉じていても、反応とDMに気づける |
| 4. Zap | NWCでウォレット接続、Zap送信（NIP-57）、受け取ったZapの表示 | Zapを送れる |
| 5. 自分専用機能 | 【要確認】。候補：特定の人だけのフィード（NIP-51リスト）、キーワードフィルタ・ミュート、日本語リレー優先、ビットコイン話題専用タブ | 既存クライアントを開かなくなる |

やらないこと（初期）：App Store公開、Android対応、長文記事（NIP-23）の作成。新規アカウント作成とメディアのアップロード（Blossom）は、のちに本人の依頼で足した（10-2・10-10 章）。

## 5-2. DMと通知の仕組み

DMはNIP-17で暗号化してやり取りし、通知はアプリとは別の小さな通知サーバーがリレーを見張ってiPhoneへプッシュする。iPhoneはアプリを閉じるとリレーとの接続が切れるため、アプリ単体では閉じている間のいいねやDMに気づけない。

### DM

- NIP-17（NIP-44暗号化＋NIP-59ギフトラップ）で送受信する。古いNIP-04のDMは受信して表示だけ対応し（一覧に「NIP-04 旧形式」と表示）、送信には使わない
- DMを受け取るリレーの一覧（kind 10050）を設定画面で管理する
- リモート署名（Clave）の場合、DMの復号もClaveに依頼する。会話を開くたびに復号の依頼が増える点に注意し、復号済みの本文は端末内にだけ保存する
- 画面：会話一覧と会話画面。既読・未読は端末内で管理する

### プッシュ通知

1. 通知サーバーが複数のリレーを常時購読し、自分の公開鍵宛て（pタグ）のイベントを拾う
2. 対象：リアクション（kind 7）、返信・メンション（kind 1）、リポスト（kind 6）、Zap受領（kind 9735）、DM（kind 1059）
3. 該当イベントが来たら、Expo Push Service経由でAPNs（Appleのプッシュ通知）へ送る
4. 通知をタップすると、該当の投稿・会話画面が開く

- 表示例：「〇〇さんがいいねしました」＋投稿の冒頭。DMは本文を載せず「新しいDMが届きました」だけ（サーバーは暗号文を読めない）。付録Aの `Push` を参照
- サーバーに秘密鍵は置かない。npubだけで動き、監視するのは自分の公開鍵だけ
- 実装：Node.js + NDK。アプリから通知用トークンを登録するAPIを1つ持つ
- 通知の種類ごとのオン・オフと、重複通知の防止（同じイベントは1回だけ）を設定画面とサーバーで扱う
- 置き場所は【要確認】。常時接続が必要なので、Vercelのようなサーバーレスは向かない
- 参考：Nosの通知サービス（https://github.com/planetary-social/nos-notification-service-go）。ユーザーのリレーと端末トークンを受け取り、リレーのイベントを処理してAPNsに通知を送る構成

## 6. 画面構成

下部メニュー4つ（01 Feed・02 DM・03 Alerts・04 Me）と、上に重ねて開く画面で構成する。

| 画面 | 種類 | 内容 | フェーズ | 見本 |
| --- | --- | --- | --- | --- |
| ログイン | 初回のみ | 読み取り専用 / リモート署名 / アプリ内保存を選ぶ | 1〜2 | なし（7章のスタイルで作る） |
| ホーム（Feed） | タブ | タイムライン。上部でフィード切り替え（フォロー、自分専用フィード） | 1、5 | A-1 |
| スレッド | 重ね表示 | 投稿と返信のツリー | 1 | なし |
| ユーザー | 重ね表示 | プロフィール、投稿一覧、フォロー・DMボタン | 1、3 | なし |
| 投稿作成 | モーダル | 新規投稿・返信 | 2 | なし |
| DM一覧 | タブ | 会話の一覧、未読バッジ | 3 | A-3 |
| DM会話 | 重ね表示 | メッセージのやり取り | 3 | A-4 |
| 通知（Alerts） | タブ | いいね、返信・メンション、リポスト、Zap | 3 | A-2 |
| Zap | シート | 金額選択（21・210・2,100などのプリセット）、コメント、送信 | 4 | なし |
| プロフィール（Me） | タブ | 自分の投稿一覧 | 1 | なし |
| 設定 | 重ね表示（Meから） | アカウント、リレー、DM用リレー、通知のオン・オフ、ウォレット接続（NWC）、フィルタ、テーマ、ブラウン管効果のオン・オフ | 1〜5 | なし |

見本のない画面は、7章の部品を組み合わせて同じ見た目で作る。

## 7. デザイン（Sats-OSスタイル）

> **2026-10-20 に作り直した。** 本人の依頼「元のコンセプトはもう無視して良いので、一般的な SNS のように見やすく。ただし押せるスタンプなどオリジナリティも持たせて」により、この章と付録A の見た目（ドット絵・ウィンドウ・ブラウン管効果・6 テーマ）は**使っていない**。いまの見た目は 10-3 章。この章は経緯として残している。

見た目は本人の個人サイト（Sats-OS）と同じスタイルにそろえ、「Sats-OSの中で動くnostrアプリ」として見せる。付録Aの見本HTMLが正解の見た目。

### 色（Genesisテーマ・既定）

| トークン | 値 | 用途 |
| --- | --- | --- |
| papier | #120e09 | 背景・ウィンドウ |
| bg-lo | #0c0906 | メニューバー・下部メニューの背景、入力欄 |
| grid | #2a1d10 | 未読行・相手の吹き出し・画像の枠内 |
| rouille | #7e2a16 | 大きな数字・見出しの影、主ボタンの影 |
| braise | #d9481c | ウィンドウの影、番号（01〜04）、状態表示、未読バッジ |
| encre | #f7931a | 枠線・主ボタン・強調・名前・選択中のメニュー |
| creme | #f3e3c3 | 文字 |
| dim | #9a7a52 | ラベル・補足・時刻 |
| line | #5a4020 | 細い区切り線（破線）・非選択ボタンの枠 |

テーマはサイトと同じ6種類を設定画面で切り替えられるようにする。トークン名は共通で、値だけ差し替える。

| テーマ | papier | grid | rouille | braise | encre | creme | dim | line | bg-lo |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Genesis（既定） | #120e09 | #2a1d10 | #7e2a16 | #d9481c | #f7931a | #f3e3c3 | #9a7a52 | #5a4020 | #0c0906 |
| Cold Storage | #0a1220 | #14243a | #1d3a5c | #3b7fc4 | #8fd3ff | #e6f6ff | #6f8fb0 | #24405f | #060b14 |
| Lightning | #120a1a | #24143a | #4a2a6e | #9b4dff | #ffd31a | #fff6c8 | #a08bb8 | #3d2760 | #0a0610 |
| Mempool | #0a140c | #13261a | #1f4a2a | #3fa34d | #b8f046 | #eaffd0 | #7fa078 | #24452c | #050b06 |
| Paper Wallet（明るい） | #efe6d2 | #e0d4ba | #cdb994 | #b5452a | #3a2c1c | #0e0a06 | #7a6448 | #cdb994 | #e0d4ba |
| Fiat | #1a1a1a | #262626 | #3a3a3a | #6a6a6a | #a0a0a0 | #d0d0d0 | #808080 | #3a3a3a | #111111 |

Paper Walletだけは明るいテーマなので、主ボタンの上の文字色は papier（#efe6d2）にする。

### 文字

- 見出し・大きな数字・下部メニューの英語ラベル：Jacquard 12（ピクセルのブラックレター）。見出しと数字には rouille の影（4px 4px 0、ぼかしなし）
- 本文・ラベル・ボタン：DotGothic16（ドットフォント、日本語対応）
- 主な大きさ：画面見出し 52px、メニューバーのロゴ 22〜26px、下部メニューのラベル 24px、名前 15px、本文 14px、補足 11〜12px

### 部品

- **メニューバー**（最上部、高さ36）：左に ₿（encre）＋「Sats-OS」＋「/ nostr」（dim）。右にブロック高（四角いLEDが encre で光る）。下に encre の2px線。ブロック高は接続中リレーやmempool.spaceから取る【要確認：取得元】
- **パスバー**（高さ30）：`~/nostr / home.feed` のように現在地を表示。右に「ESC — 一覧」などの戻り先、またはリレー数
- **ウィンドウ**：本体はすべてウィンドウの中に置く。encre の3px枠、ぼかしなしの影 6px 6px 0 braise。タイトルバーは3列で、左に状態（`● live`、`⚡ 5 new`、`■ NIP-17` など braise）、中央にファイル名風のタイトル、右に `−＋×`（dim、飾り）
- **下部メニュー**（高さ92、下に22の余白）：4等分。各マスに番号（01〜04、braise）、英語ラベル（Jacquard 12）、日本語の補足（10px、dim）。選択中のマスは encre で塗りつぶし、文字は papier。未読数は番号の横に braise の四角いバッジ
- **ボタン**：角丸なし。主ボタンは encre 塗り＋papier 文字＋影 4px 4px 0 rouille。普通のボタンは line の2px枠。選択中のフィルタは encre 塗り
- **区切り**：一覧の行の間は line の1px破線
- **タグ**（通知）：ZAP は encre 塗り、LIKE は braise 枠、REPLY は creme 枠、REPOST・MENTION は dim 枠。小さく四角い
- **吹き出し**（DM）：相手は grid 塗り＋line 2px枠、自分は encre 塗り＋papier 文字＋rouille の影。角丸なし。上に `mika · 18:02` のような名前と時刻
- **入力欄**：bg-lo 塗り＋line 2px枠、先頭に `>`（encre）、プレースホルダーは `message_`
- **bitty**：本人のキャラクター。小さなドット絵で、ホームのウィンドウのフチに座っている。いまのドット絵のままでよい（2026-10-20 本人確認。スプライトの差し替えはしない）
- **ブラウン管効果**：画面の縁を暗くする内側の影（inset 0 0 140px rgba(0,0,0,0.85)）と、うっすらした走査線（1px暗い線を3px間隔）。設定でオフにできる

### 動き

- なめらかに動かさず「コマ送り」にする（CSSの steps のような段階的な動き）。ウィンドウの開閉、ボタンの塗りつぶし、タブの切り替えに使う
- Zap送信時、新しい通知の到着時に触覚フィードバック（expo-haptics）
- 効果音はサイトと同じ系統の短い合成音（ビープやクリック）。設定でオフにできる
- iOSの「視差効果を減らす」がオンなら動きを止める
- 文字サイズはiOSの設定（Dynamic Type）に追従させる。ただしJacquard 12の飾り見出しは大きくなりすぎないよう上限を設ける

### プッシュ通知の見た目について

ロック画面に出る通知は、iPhoneの仕組み上、枠や文字の見た目を変えられない。決められるのはアプリのアイコンと文言だけ。アイコンは Noroshi のもの（夜空の丘で上げた狼煙を奥の丘が受け継ぐ絵、`assets/icon/noroshi-square.svg`）。当初の案（papier の地に encre の枠と ₿）から変えた。

## 8. 開発・配布フロー

1. 準備：MacBookにXcode、Node.js、Expoアカウント、GitHubリポジトリを用意。Apple Developer Programに登録する
2. 雛形作成：Expo（TypeScript、Expo Router）のプロジェクトを作り、このファイルをリポジトリの `CLAUDE.md` として置く
3. 開発中の確認：NDK MobileはSQLiteなどネイティブ機能を使うため、Expo Goではなく開発ビルド（expo-dev-client）でシミュレーターと実機を確認する
4. フェーズ完了ごと：EAS Buildでビルドし、TestFlightで実機に配信して数日使う
5. 気づいた点をこのファイルに追記し、次のフェーズに進む

READMEには、初心者向けに「開発ビルドの起動方法」「EAS BuildとTestFlightへの配信手順」「通知サーバーの起動方法」を書く。

## 9. 参考リポジトリ

| 名前 | 何に使うか |
| --- | --- |
| NDK（https://github.com/nostr-dev-kit/ndk） | Nostr処理の本体。ndk-mobileを含む |
| ndk-mobile-sample（https://github.com/pablof7z/ndk-mobile-sample） | NDK Mobileの最小サンプル |
| Olas（https://github.com/pablof7z/snapstr） | NDK Mobileで作られた実アプリ |
| Klk（https://github.com/espetro/klk） | Expo + NativeWind + NDK Mobileの構成例 |
| Clave（https://github.com/DocNR/clave） | iOSのNIP-46署名アプリ（連携相手） |
| nos-notification-service-go（https://github.com/planetary-social/nos-notification-service-go） | 通知サーバーの構成例（リレー購読→APNs） |
| NIPs（https://github.com/nostr-protocol/nips） | Nostr仕様の原文 |

## 10. 使い勝手と見た目の改善（2026-10-20、ブランチ `claude/great-heisenberg-4rkavt`）

フェーズ1〜5の実装（`claude/eloquent-thompson-v0qg4w`、iOS 27 の UIScene 対応込み）を土台に、使い勝手と見た目を直した。作り直し版（`claude/modest-bohr-spf7j7`）からはエラー画面とフォント読み込みの上限時間だけを取り込んだ。

方針：

- **ネイティブ機能を持つライブラリは足していない**（実機で確かめられないため）。アイコンは pixelarticons（MIT）の SVG を `scripts/make-icons.mjs` でパスに変換して同梱し、react-native-svg で描く
- 画面の確認は Web 版（390×844）と開発リレー（`npm run dev-relay -- --seed`）で行った。iOS だけの動き（スワイプで戻る、Modal、触覚）は実機で確認が必要

直した不具合：

- タイムラインを開くと、新着が画面の上に押し出されて途中から表示されていた（FlashList v2 の maintainVisibleContentPosition が既定でオンのため）。先頭にいるときは新着をそのまま上に足し、読み進めている間は溜めて「↑ N new」で知らせる（`src/nostr/useNoteFeed.ts` の setFrozen / pending）
- 長い日本語の投稿が折りたたまれなかった（全角を 1 文字として数えていた）。画面上のおおよその行数で判定する
- Web 版で Modal の中の文字が黒くなっていた（テーマの CSS 変数が届かない）。`ThemeScope` で Modal の中にも色を効かせる

足した主なもの：README の「使い勝手の改善」の表を参照。

見やすさを優先して、7章・付録Aから変えたところ（本人の依頼「とにかく使いやすくて見やすく」による）：

- 投稿の行は「左にアイコン、右に名前・呼び名（NIP-05）・時刻・本文」の 2 列にした（見本は名前と npub の 1 行）。npub は一覧では出さない
- 本文・自己紹介・DM の文は既定で端末の標準の書体（`BodyText`、16px）。DotGothic16 は設定でいつでも戻せる。見出し・メニュー・名前はドットのまま
- ブラウン管効果は、縁の暗さ 0.85 → 0.6、走査線 0.22 → 0.12 に弱めた
- プロフィールは大きなバナー（128px）とアイコン（84px）、「投稿／返信も／画像」のタブ。Me 画面の大きな「Me」見出しは外した

【要確認】（実機で確かめてほしいこと）：

- 画面の切り替えは既定で `animation: "none"`（コマ送り）のまま。iOS の左端からのスワイプで戻れるか。戻れないときは「設定 → 表示と音 → iOS 標準の画面切り替え」をオンにすると、横にすべる動きとスワイプで戻る操作になる
- 投稿の長押しメニュー →「共有…」・「削除」の確認が出るか（Modal が閉じ終わってから出すようにしている）
- 画像の全画面表示で、左右にめくる・2 本指で拡大ができるか
- ⚡ の長押しで既定の金額がすぐ送られるのは便利か、誤操作が怖いか（怖ければ確認を挟む）
- 検索リレー（search.nos.today、relay.nostr.band）で日本語が十分に見つかるか

### 10-2. 既存クライアントの機能をそろえる（2026-10-20）

本人の依頼「既存のクライアントたちが持っている機能は全て網羅させてください」に合わせて、Damus・Amethyst・Primal・nostter・Lumilumi などにある機能を足した。一覧は README の「ほかのクライアントにある機能」。

方針の変更：

- **ネイティブの部品を 2 つ足した**（expo-image-picker・expo-video）。画像の添付と動画の再生には欠かせないため。どちらも使うときに `require` し、入っていない古いビルドでは落ちずに代わりの動き（ブラウザで開く・案内を出す）にする。使うには EAS Build で作り直す
- 画像の置き場所は Blossom（BUD-02）。既定は `https://blossom.primal.net`（設定で変更可）
- 純粋な JavaScript のライブラリとして qrcode-generator（MIT）を足した

【要確認】（実機で確かめてほしいこと）：

- 画像の添付：写真の選択画面が出るか、blossom.primal.net へのアップロードが通るか（通らなければ、設定で nostr.build など別の Blossom サーバーに変える）
- 動画：タップでその場で再生できるか、全画面にできるか、スクロールで画面から外れたあとに音が残らないか
- 「トレンド」：nostr.band の API に届くか（Web 版の確認環境からは接続できなかった）
- アカウントの切り替え：リモート署名のアカウントどうしで切り替えたとき、署名アプリとの接続がそれぞれ保たれるか。プッシュ通知は使っているアカウントのものだけが届く
- Lightning インボイスの「払う」：確認のダイアログが出てから支払われるか

### 10-3. デザインの作り直し：Misskey 風＋Noroshi の個性（2026-10-20）

依頼の流れ：「一般的な SNS のように見やすく、押せるスタンプなどの個性も」→「Misskey みたいな感じ」→「もうちょい個性を足したい」→ 狼煙の案で決定。リレーの初期値は「nostter と同じ感じに」。

色（`src/theme/themes.ts`。トークン名は共通で、ライト／ダークで値を差し替える）：

| トークン | ライト | ダーク | 用途 |
| --- | --- | --- | --- |
| page | #f1eef5 | #0f0c1c | 画面の地 |
| panel | #ffffff | #1b1729 | カード・一覧の地 |
| chip | #f4f1f8 | #262137 | 入力欄・反応のチップ・相手の吹き出し |
| line | #ebe6f0 | #2a2540 | 区切り線 |
| fg / sub | #2f2a3b / #8f899c | #ece7f7 / #8f88a8 | 文字 / 補足 |
| accent | #ff7a2f | #ff8a3d | 炎・主ボタン・選択中 |
| soft | #fff0e6 | #3f292c | 未読・選択中の薄い地 |
| hot / deep | #ff5268 / #d9541a | #ff6b7a / #e0661f | 注意・のろし中 / 濃いアクセント |

- テーマは「端末に合わせる／ライト／ダーク」（既定は端末に合わせる）
- 文字：見出し・名前・数字は M PLUS Rounded 1c（800・700、OFL）。本文は端末の標準の書体（`BodyText`）
- 部品：`Window`（上に見出し、左に戻る）、`TabBar`（メニュー・ホーム・通知・DM＋炎の投稿ボタン）、`SkyHeader`、`EmojiPicker`、`Delivery`、丸いボタン（主ボタンは左下だけ尖らせる）

Noroshi らしさ（ここを崩さない）：

- **空と狼煙**：ホームの上の空は時刻で朝・昼・夕方・夜に変わり、丘の上に「つながっているリレーの数」だけ狼煙が灯る
- **のろしスタンプ**：`assets/stamps/` の 8 枚。初めて使うときに自分の Blossom サーバーへ置き（同じ画像があれば HEAD で確かめて使い回す）、NIP-30 のカスタム絵文字（`:noroshi_iine:` ＋ emoji タグ）として送る。DM では大きなスタンプとして出す
- **のろし中**：3 時間で 10 件以上反応のある投稿に、左の線とけむり
- **のろしを継ぐ**：リポストのつながり（A → B）を出す
- **リレーに届いた**：投稿するとリレーごとの丘が灯り「N / M のリレーに届いた」
- **のろし台**：プロフィールのバナーがない人は、今週の投稿数だけけむりが立つ空

リレー（`src/config/relays.ts`）：初期値は nostter と同じ日本語向けの 6 つ。自分の NIP-65 一覧があればそれも足す（設定でオフにできる。2026-10-21 に「NIP-65 だけを使う」から変えた。10-7 章）。プロフィールなどの取得には purplepag.es・user.kindpag.es・directory.yabu.me も使う。

【要確認】（実機で確かめてほしいこと）：

- のろしスタンプ：初回のアップロード（既定は blossom.band）が通るか。ほかのクライアント（nostter・Amethyst など）で絵として見えるか
- ホームの空：ステータスバーの文字（白）が空の上で読めるか、セーフエリアの高さが合っているか
- 画面の切り替えは iOS 標準の横にすべる動き（スワイプで戻れる）に戻した
- プッシュ通知は、まず **ntfy（Apple Developer Program なし）** で作った（2026-10-20 本人の決定）。`server/.env` の `WATCH_PUBKEY` を書くと、アプリからの登録なしでその人宛ての通知を ntfy に送る（`server/src/ntfy.js`）。Expo Push の仕組みも残してあり、有料プログラムに入ったら切り替え・併用できる
- ntfy：iPhone の ntfy アプリで購読して届くか、タップで Noroshi が開くか（URL スキーム `satsosnostr://`）。自宅の Windows で常時起動できるか
- サイファーパンク／プログラム風の案（ターミナル・エディタ・ネオン）を画像で出したが、いまは見送り（「とりあえず前回のデザインで」）

### 10-4. 実機で見つかった不具合（2026-10-20、ブランチ `claude/determined-cori-abes75`）

本人の報告：「人の投稿にいいねを押せない」「いいねのスタンプの種類もない」「表示的におかしいところが多い」「DM が見れない」。

原因（どれも Release ビルドでアプリを開き直したあとに起きる）：

- **アプリ内保存（Face ID）のログインが、開き直すと読み取り専用に戻っていた。** NDK は起動時に Keychain の記録から署名者を作り直すが、その種類の登録（`registerSigner`）が `login.tsx` の読み込みでしか行われていなかった。開発ビルドは起動時に全画面のファイルを読むので気づかなかった。いまは `src/nostr/signers.ts` を `ndk.ts` から読み込んで、起動の最初に登録する
- **リモート署名（Clave など）は、開き直すと署名アプリの返事を受け取っていなかった。** NDK の `NDKNip46Signer.fromPayload` は返事の待ち受けを始めないため、署名・復号が永遠に終わらなかった。作り直した直後に待ち受けを始める
- 署名と DM の復号には上限時間を付けた（署名 45 秒、DM の復号 30 秒）。署名アプリが返事をしないときは知らせ、DM は「もう一度読む」でやり直せる
- 読み取り専用のときにいいね・返信などを押すと、黙って何もしなかったのを、理由とログインのしかたを知らせるようにした

あわせて直したもの：

- DM：自分の DM 用リレー（kind 10050）からも読む。読むのに認証（NIP-42）が要るリレーには、そのリレーにだけ認証する
- のろしスタンプ：画像の置き場所はいくつかの Blossom サーバーで探し、なければ順に上げてみる。リアクションの表示は同梱の絵を使う
- リモート署名で求める権限に、削除（kind 5）・リスト・リレー認証（22242）・Blossom（24242）などを足した（新しくつなぐときから効く）
- 通知・DM の一覧で、未読の行の間の区切り線の左が白く抜けていた

【要確認】：

- 更新して開き直したあと、設定 → アカウントが「読み取り専用」になっていないか。なっていたら、そのアカウントは読み取り専用でログインしていたので、「アカウントを追加」から署名方式でログインし直す
- Clave でログインしている場合、いいね・DM の復号で Clave の確認が出るか。出ないまま 45 秒たつとエラーを出す
- 「表示がおかしい」の残り：Web 版（390×844）では上の区切り線以外に崩れは見つからなかった。iPhone でだけ起きている崩れがあれば、スクリーンショットで場所を確かめる

### 10-5. 全体の点検（2026-10-20、ブランチ `claude/determined-cori-abes75`）

本人の依頼「まだバグが多い。一つ一つ確かめて修正して」。コードの点検（タイムライン／投稿・プロフィール／DM・通知・設定の 3 つに分けて、NDK のソースと突き合わせた）と、Web 版＋開発リレーでの操作（投稿・返信・返信への返信・いいねと取り消し・リポスト・DM 送信・フォロー・検索・設定）で確かめた。リレーに届いたイベントのタグも見て確かめた。

NDK まわりで気をつけること（同じ不具合を作らないために）：

- `NDKEvent.reply()` は返信先の e タグ（返信先自身の reply 印も）を写すので使わない。`actions.ts` の `replyTags` で NIP-10 の root / reply を組み立てる
- `@nostr-dev-kit/react` の `useEvent` は対象が変わっても取り直さない。`eventCache.ts` の `useFetchEvent` / `useNote` を使う
- `NDKRelaySet.fromRelayUrls` でふだんつないでいないリレーを使うと、NDK が 30 秒で切る。続けて使うリレーは `ndk.addExplicitRelay` でつなぎ、使い終わったら外す（DM 用リレー・日本語／リレーのフィード）
- iPhone は裏にいる間に接続が切れ、NDK はつなぎ直しても購読を送り直さない。長く続ける購読は、戻ったとき（AppState）に作り直す（`useNoteFeed`・`Services`）
- 署名を待つところには必ず上限を付ける（`signers.ts` の `signEvent`・`signAndPublishReplaceable`・`withSignerTimeout`）。`publishReplaceable()` や `publish()` に署名を任せない
- `NDKNip46Signer.stop()` は、つながった署名者に呼ばない（返事を受け取れなくなる）
- iOS のシート（`presentation: "modal"`）の中では KeyboardAvoidingView が効かない。`useKeyboardInset` を使う

【要確認】（実機で確かめてほしいこと）：

- Clave の nostrconnect:// で、承認してアプリに戻ったときにログインが終わるか（裏にいる間に返事を取りこぼすと進まない。そのときは「やめる」→ bunker:// を使う）
- アプリを数分閉じてから戻ったとき、タイムライン・通知・DM の新着が続けて届くか
- 投稿画面で、キーボードを出したときに「のろしを上げる」が見えるか
- 初めて DM を読み込んだとき、過去の DM は既読として始まる（全部が未読のバッジにならないように）。それでよいか

### 10-6. Web サイトとして公開（2026-10-20、ブランチ `claude/beautiful-edison-o39kuh`）

本人の依頼「このクライアントを Web サイトでデプロイしたい」。置き場所は本人が **Vercel** を選んだ（リポジトリが非公開なので、GitHub Pages は有料プランが要る）。Web 版のログインに **ブラウザ拡張（NIP-07）** を足すことも本人が選んだ。手順は README の 3-2 章。

- `vercel.json`：`npm run build:web`（`expo export --platform web` ＋アイコンの写し）で `dist/` を作る。ファイルがない URL は `index.html` を返す（`app.json` の `web.output` は `single` のまま）
- `public/index.html`（日本語・テーマ色・ホーム画面のアイコン・`viewport-fit=cover`）と `public/manifest.webmanifest`
- **ログイン**：Web 版だけ「ブラウザ拡張（推奨）」を 1 番目に出す（`NDKNip07Signer`）。NDK が `nip07` の署名者を保存・復元するので、再読み込みしてもログインが残る。ログイン方式（`SignerMode`）に `extension` を足した。Web 版の「アプリ内保存」は「秘密鍵を入れる（保存しない）」と書き、Face ID・Keychain の文言を出さない
- **確認のダイアログ**：react-native-web の `Alert.alert` は何もしない（ログアウト・投稿の削除・フォロー解除・請求書の支払い・エラー表示が、Web 版では黙って何も起きなかった）。`Alert` は `react-native` からではなく **`@/lib/alert` から import する**。Web 版（`alert.web.ts`）はブラウザの `confirm` / `alert` で出す。ボタンは「やめる（cancel）」と実行するボタン 1 つまでの形にそろえる
- 確かめたこと：開発リレー＋差し込んだ NIP-07（Playwright）で、ログイン → 投稿 → 投稿の削除（確認が出る）→ 再読み込みしてもログインが残る → ログアウト（確認が出る）。コンソールのエラーなし

【要確認】：

- Vercel の画面で Import して、発行された URL で公開リレーにつながるか（作業環境からは公開リレーにつながらず、確かめられていない）
- 実際の nos2x・Alby で、ログインと DM の復号（NIP-44）ができるか。拡張によっては NIP-44 に対応していない

### 10-7. yabu.me・r.kojira.io につながらない（2026-10-21）

本人の報告「なぜか yabume や kojira のリレーに繋がっていない」。nostter と同じく、自分のリレー一覧（NIP-65）を公開している人は**その一覧だけ**を使い、アプリのリレー（初期値の yabu.me・r.kojira.io など）の接続を外していた。一覧に日本語圏のリレーがないと、そこにはつながらない。

- アプリのリレーは**いつもつなぎ**、NIP-65 の一覧はそこに**足す**ようにした（`userRelays.ts` の `applyRelays`）。設定の切り替えは「自分のリレー一覧（NIP-65）も使う」
- 設定画面では、アプリのリレーを先に出し、NIP-65 の一覧から足したもの（アプリのリレーにないもの）をその下に出す
- あわせて直した：NDK は `explicitRelayUrls` に渡した配列をそのまま持ち、`addExplicitRelay` のたびに追記する。設定のリレーの配列を渡していたので、NIP-65・DM 用リレー・日本語フィードのリレーが設定の「アプリのリレー」に勝手に並び、ほかの設定を変えたときに保存までされていた。`ndk.ts` では写しを渡す

【要確認】：設定 → リレー（このアプリ）で yabu.me・r.kojira.io に緑の印が付くか。付かないときは、そのリレー自体に届いていない（設定のリレーの行と、ブラウザの Console のエラーを見る）

### 10-8. 空と狼煙の演出（2026-10-21）

本人の依頼「使っていて面白くなるような工夫」。出した案のうち本人が選んだ 3 つ（Zap の花火・ブロックの流れ星・のろしの広がり）を作った。ネイティブの部品・ライブラリは足していない（Reanimated と react-native-svg だけ）。内容は README の「空と狼煙の演出」。

- 空の演出は順番待ち（`src/lib/skyShows.ts`）に入れ、ホームの空（`SkyHeader` → `SkyShows.tsx` の `SkyShowLayer`）が見えているときに 1 つずつ上げる。同じ id は 1 回だけ
- Zap の花火：`alerts.ts` が、購読の EOSE より後に届いた Zap を入れる。閉じていたあいだの分は `sats-os-nostr.sky.lastZap.<pubkey>` より新しい Zap を、開いたときに 3 つまで入れる（初めての端末では昔の Zap を上げない）
- 流れ星：`src/lib/blocks.ts`。ホームが見えていて、アプリが前にあるあいだだけ 1 分ごとに `https://mempool.space/api/blocks/tip/height` を読む。最初に読んだ高さでは流さない
- のろしの広がり：`src/nostr/spread.ts`（推しはかり）、`SpreadSky.tsx`（絵）、`app/spread/[id].tsx`。リポスト（kind 6・16 の e タグ）と引用（kind 1 の q タグ）を 1 人 1 回、いちばん早いものだけ数える。フォロー一覧は先に継いだ 80 人分まで取る。絵は 40 人まで
- 設定（表示と音）：「Zap で空に花火」「新しいブロックで流れ星」。どちらも初期はオン
- 確かめたこと：Web 版＋開発リレーで、Zap の受け取り → 紙吹雪（朝）と札、mempool.space の応答を差し替えて流れ星、夜の空で空の長押し → 花火と流れ星、広がりの画面（作者 → B → C、B → F、C → E の引用、つながり不明の D）。コンソールのエラーなし

【要確認】：

- 実機（iPhone）で花火・流れ星がなめらかに動くか、空の高さ（ステータスバーの下）に収まっているか
- 花火の大きさの段階（100 / 1,000 / 1 万 sats）は好みに合うか
- 広がりの推しはかりが、実際の投稿で納得できるつながりになるか

### 10-9. 見た目・使いやすさ・不具合の見直し（2026-10-21）

本人の依頼「もっとおしゃれに、使いやすく、バグがないように」。設計案（A 不具合・B 見た目・C 使いやすさ・D 自動の確認）を出して承認をもらい、1 つのプルリクエストにまとめた。内容は README の「見た目・使いやすさ・不具合の見直し」。

同じ不具合を作らないための決まり：

- 自分で送った反応・返信は、数を先に足したら `markCounted(event.id)`。Zap は id がわからないので `bumpZapStats`（あとで届く自分の受領で二重に足さない）
- 一覧の条件の中身（フォロー・リスト・ブックマーク）が変わっても、`useNoteFeed` の key は変えず `revision` を変える。key を変えると一覧が空から読み直しになり、読んでいた位置も消える
- ミュートの判断は `mute.ts`（`useMutedPubkeys`・`isMuted`）だけを使う。端末内のミュートと NIP-51 のミュート一覧（Services が `setMuteList` で入れる）を合わせたもの。通知・DM の数と音もこれで判断する
- リレーをつなぐ・切るのは `relayUse.ts` の `holdRelay` / `releaseRelay` だけ。`ndk.addExplicitRelay` / `ndk.pool.removeRelay` を直接呼ばない（ほかの用途で使っているリレーまで切れる）
- 共有は `lib/share.ts` の `shareText`（共有できないブラウザではコピー）
- パソコンの広い画面は `WideFrame`（`useWide`）。下のメニュー（TabBar）は広い画面では出さない。キーボード操作は `useWebKeys` / `useScreenWebKeys`（入力欄より先に受け取る。打っているあいだは反応しない）
- Web 版では、ほかの画面を開くと一覧が隠れてブラウザが位置を忘れる。`NoteList` が離れるときの位置を覚え、見えるようになったら戻す
- 直したら `npm run e2e` を通してから push する。確認を足したら、直す前のコードで失敗することも確かめる（今回、ミュート・共有・フォローの確認は直す前のコードで失敗した）

【要確認】：

- iPhone で、空が縮む動き・星のまたたき・読み込み中の影がなめらかか（確かめたのは Web 版だけ）
- 返信・Zap のあと引っぱって更新しても数が 2 倍にならないか（Web 版では引っぱって更新ができず、自動の確認では「返信 1 件」までしか確かめていない）
- パソコンの 3 列の幅（左 250・真ん中 600・右 320）とキーボード操作が使いやすいか
- 共用のパソコンで Web 版を使うとき、DM がブラウザに残る（ログアウトで消える）ことでよいか

### 10-10. アカウントの作成・複数アカウント・細部の見直し（2026-10-21）

本人の依頼「できるだけクオリティを高くして UI やバグや細かい動作を修正して」と、途中で足された「新しいアカウントを作れる（npub nsec）ように。同時に幾つかのアカウントにログインして操作できるように」。内容は README の「アカウントを作る・いくつも同時に使う」。

- **新しく作る**（`src/components/login/CreateAccount.tsx`・`src/nostr/newAccount.ts`）：nsec を控えたと答えるまで始められない。始めるとプロフィール・リレー一覧・DM 用リレーを出す
- **Web 版の鍵の保存**（`biometricSigner.web.ts`・`keyUnlock.ts`・`UnlockPrompt`）：ncryptsec だけを保存し、使うときにパスワードを聞く。「あとで」と答えたら 30 秒は聞き直さない（DM の復号がまとめて頼むため）
- **複数アカウント**：ログインしたアカウントはそれぞれの署名者を持ったまま。投稿画面では使用中でないアカウントでも投稿できる（`publishNote` の `as`）。切り替えは `useAccountSwitcher`（マイページ・下のメニューの長押し）と、広い画面の左のメニュー

同じ不具合を作らないための決まり（10-9 に足す）：

- 外のリンクを開くのは `lib/openUrl.ts` の `openUrl` だけ（`Linking.openURL` を直接呼ばない。`javascript:` などを開かない）
- ミュートの切り替えは `mute.ts` の `mute` / `unmute`、状態は `useMuteState`（端末内か NIP-51 の一覧か）。NIP-51 の一覧から外すときは確かめてから
- 画面の上に重ねて開くもの（Modal）は `lib/overlay.ts` の `useOverlayOpen` で数える。GlobalKeys の Esc はそのあいだ下の画面に戻らない
- SVG のグラデーションの id は `lib/svgId.ts` の `useSvgId` で作る（Web では id がページ全体で共通）
- 送り先のリレーにつないでいないかもしれないときは、送り終わるまで `holdRelay` してから送る（DM）

【要確認】：

- iPhone で「新しく作る」→ Keychain の保存（Face ID）が出るか。作ったアカウントがほかのクライアント（nostter など）で名前つきで見えるか
- Web 版で、保存した鍵のパスワードを聞く画面が、開き直したあとの最初の署名・DM で 1 回だけ出るか
- 投稿画面でほかのアカウントを選んで投稿できるか（リモート署名のアカウントは、その署名アプリが返事をできる状態のとき）
- いいね・リポスト・Zap は今のところ「使用中のアカウント」だけ。ほかのアカウントでも押したいか

### 10-11. いいねのたびの署名の確認・いいね・リレーの接続（2026-10-22）

本人の報告「毎回いいねとか押すたびに署名を求められて使いにくい」。アプリ内保存（Face ID）は、30 秒たつと鍵を手放していたので、間をあけて押すたびに Face ID が出ていた。

- 既定を「アプリを開いたときに 1 回だけ」にした（`prefs.unlockOnce`、`biometricSigner.ts`）。10 分以上アプリを閉じていたら鍵を手放し、次に使うときにまた Face ID を求める。ログアウトでも手放す
- 設定 → アカウントでオフにすると、今までどおり署名のたび（30 秒は続けて使える）
- リモート署名・ブラウザ拡張の確認は、相手のアプリ側の「いつも許可」で止める（設定に案内を出した）

あわせて（本人の依頼「いいねをもっと簡単に押せるように、リレーとの接続、UI と全体の質の底上げ、アカウントを新しく作る機能」）：

- いいね：♥ は 1 回で送る・もう一度で取り消し（`toggleQuickReaction`）。絵文字は ☺ と ♥ の長押し。送るものは `prefs.quickReaction`。いいねのような何度も押す操作は `runAction(fn, null)` で知らせを出さない
- リレー：`relayHealth.ts` の見張り番。NDK は、あとから足したリレーの最初の接続・つなぎ直しの 1 回目に失敗すると次を予約しないことがあり、何度も切れると flapping で止める。使うと決めたリレー（`isHeld`・explicitRelayUrls）だけを、15 秒〜5 分の間をあけてつなぎ直す。今すぐのとき（ボタン・アプリに戻った・online）は NDK の予約を取り消してからつなぐ
- アカウントの作成は 10-10 章で入っている。ログイン画面の上に入り口を足した

【要確認】：

- iPhone で、開いたときの Face ID が 1 回だけになったか。10 分以上閉じて戻ったときにまた出るか
- いいねの ♥ が押しやすいか（☺ と並んで押しまちがえないか）
- 公開リレーで、切れたリレーが自動で戻るか（作業環境からは公開リレーにつながらず、テスト用リレーを止めて戻す確認だけをした）

### 10-12. 新しく作ったアカウントで操作できない（2026-10-22）

本人の報告「アカウントを作るを押しても、新しいアカウントが作成して操作できるようにならない」。作るところから、投稿・いいね・フォロー・DM までを 1 つずつ確かめて直した（README の「新しく作ったアカウントで動かなかったところ」）。

- 決まり：ログイン画面の「接続中…」とエラーは、開いている方式の中（`Option` の `footer`）に出す。押せない理由のあるボタンは disabled にせず、押したらわけを出す
- 決まり：フォローは `components/followAction.ts` の `changeFollow` を使う（kind 3 がないときに確かめて空から作る）。作るときは `newAccount.ts` が空の kind 3 も出し、`rememberContacts` で手元に覚える
- 自動の確認に「作ったアカウントで投稿・いいね・フォロー・DM」（375×667）と「kind 3 がないアカウントのフォロー」を足した。どちらも直す前のコードで失敗した

【要確認】：iPhone で作ったアカウントで、投稿・いいね・フォロー・DM ができるか。前に作ったアカウントでフォローを押すと「フォロー一覧を新しく作りますか？」が出るか

### 10-13. やさしい見た目と、固まらない動き（2026-10-22）

本人の報告「投稿するときの UI に強く違和感」「UI をもっと丁寧に、優しい可愛い感じに」「動作が遅い」「よく固まる」。README の「やさしい見た目と、固まらない動き」。

同じ不具合を作らないための決まり：

- 入力欄は `TextField` を使う（打っているあいだの縁を出す）。自前の `TextInput` には `outlineStyle: "none"` と、縁の色の切り替えを付ける。ブラウザの黒い枠は `global.css` で消している
- たくさん届くもの（反応の数・通知）は、1 件ずつ store に書かない。`stats.ts` の `draft` / `scheduleFlush`、`alerts.ts` の `pendingItems` のようにまとめて書く
- 重い処理を続けて回すときは、8 ミリ秒ごとに `setTimeout(0)` で画面に順番を返す（`sigQueue.ts`・DM の `drain`）
- 署名の確かめは `sigQueue.ts`（NDK の `signatureVerificationFunction`）。数えるだけの購読は `skipVerification: true`
- 自動の確認に「反応がたくさんある投稿が並んでも、ホームが固まらない」（描画のすき間の合計 900ms・最長 500ms まで）を足した。直す前のコードでは合計 2.6 秒で失敗した

【要確認】：

- iPhone で、タイムラインのスクロール・開いたときの引っかかりが減ったか（確かめたのは Web 版だけ）
- 見た目のやわらかさの方向（丸い地・淡いオレンジの縁・影）が好みに合うか。もっと可愛く寄せるなら、色（パステル）や絵（狼煙のキャラクター）まで変えるか

### 10-14. 便利な機能と、Noroshi だけの機能（2026-10-22）

本人の依頼「オリジナリティに欠けるのとデザインが地味。もっと便利な、あるいは独創的な機能を」。出した案から本人が 8 つすべてを選んだ（便利：ここまで読んだ・今日のハイライト・キーワード通知・連投／独創：空の合図・焚き火・星座・のろし日記）。見た目は見本（ガラス風・ポップ・夜の焚き火・和紙と墨・藍と金）を出したうえで「以前のオレンジのスタイルをブラッシュアップする」に決まった。内容は README の「便利な機能と、Noroshi だけの機能」。

同じ不具合を作らないための決まり：

- 空の合図は NIP-38（kind 30315、d=general、NIP-40 の expiration）。出すのは `status.ts` の `setStatus`（下ろすときは本文を空にして上げ直す）。読むのは `useStatus` / `useLiveStatuses`（期限の切れたものは出さない）
- キーワード通知の購読は数が多いので `skipVerification` にし、言葉に当たったものだけを `verifyInSlices` で確かめてから通知に入れる。検索リレーは `holdRelay` でつなぎ、読み終わったら離す
- 連投は `lib/thread.ts` の `splitThread` / `numberThread` で分け、`publishNote` の返信先に、ひとつ前の投稿を渡してつなげる。絵文字・画像のタグは、その本文にあるものだけを付ける
- Pressable の `style` を関数で渡すと、NativeWind が色（backgroundColor）を落とすことがある（Web 版で確かめた）。地の色は `className`（`bg-accent` など）で付け、関数の style は opacity などだけにする
- 数えるだけの購読（星座・のろし日記）は `skipVerification: true`、同じ投稿はいくつものリレーから届くので id で 1 回だけ数える

【要確認】：

- iPhone で、ホームの空に合図の札が収まっているか（合図があるときは空を少し高くしている）
- 公開リレーで、キーワード通知の検索リレー（search.nos.today・nostr.wine）が日本語の言葉で見つけてくれるか（作業環境からは確かめられない）
- 連投の 1 つの長さ（300 文字ほど）と番号の付け方（1/N）が好みに合うか
- 星座・のろし日記の数え方（取りに行くのは自分の最近の反応 600 件、日記は 1 年分を 500 件ずつ 8 回まで）で、実際のアカウントで納得のいく絵になるか

### 10-15. DM を送れるようにした・見た目の磨き（2026-10-22）

本人の依頼「UI は同じ方向性でブラッシュアップ」「DM の機能がバグが多くて送れないので、しっかり実装して」。内容は README の「DM を送れるようにした・見た目の磨き」。

同じ不具合を作らないための決まり：

- NDK の `relayAuthDefaultPolicy` は `dm/store.ts` の 1 か所だけ。認証するのは自分の DM 用リレーと、いま DM を送っている先のリレー（`sendingTo`）。NDK は認証を断ったリレーに二度と認証しないので、あとから認証すると決めたら `reauthIfDeclined` でつなぎ直す
- 認証が要るリレーへの購読は、認証の前に送ると閉じられ、NDK は送り直さない。リレーの `authed` で作り直す（`subscribeInbox`）。NDK は認証の途中でも `authed` を出すので、2 回作り直しても困らない形にする
- DM の吹き出しは `status`（sending / failed）を持つ。端末に保存するのは届いたものだけ。送れなかったものはダイアログで知らせず、吹き出しに残して送り直せるようにする
- 開発リレーのときにつないでよいのは、開発リレーと同じパソコンのリレー（`ndk.ts` の `isDevMachineRelay`）。公開リレーにはつながない
- `holdRelay` は、理由を数える前から NDK がつないでいたリレーに印を付け、手放しても切らない（NDK の持ち物）
- 自動の確認は、認証の要るリレー（`AUTH=1` の開発リレー、7782 番）と、だれも待っていないリレー（7799 番）を使う

【要確認】：

- 公開リレーで、相手の DM 用リレー（auth.nostr1.com・inbox.nostr.wine・relay.0xchat.com など）に送れるか。ブラウザ拡張・Clave で、認証（kind 22242）の確認が出るか（作業環境からは公開リレーにつながらない）
- 届かない DM 用リレーだと「送れませんでした」が出るまで 20 秒ほどかかる。短くしたいか（認証の確認を待つぶん長めにしている）
- DM の会話の見た目（まとまり・アイコン・時刻の位置）が好みに合うか

### 10-16. 速さ・安全・使いやすさの底上げ（2026-10-22）

本人の依頼「UI から UX、脆弱性までできる限りクオリティを底上げ」「より早くより滑らかに投稿や DM、Zap のやりとりも」「全部まとめて直して」。アプリ・通知サーバー・UX の 3 つの監査を先に行い、見つかったものを全部直した。内容は README の「速さ・安全・使いやすさの底上げ」と、通知サーバーは README 4 章の末尾。

同じ不具合を作らないための決まり：

- イベントを送るのは `publishFast`（`src/nostr/publishFast.ts`）。NDK の `publish` は全部のリレーの返事を待つので使わない（置き換え型の `signAndPublishReplaceable` だけはそのまま）。1 つ目が受け取ったら返り、残りは裏で送る
- NDK の署名の確かめは後回し（`signatureVerificationFunction`）なので、**土台にする前・復号する前・人の名前の下に出す前**は `sigQueue.ts` の `verified(event)` で確かめる。`skipVerification: true` は数えるだけの購読（反応の数・日記・星座）にしか付けない。自分の反応の購読には付けない
- `validationRatioFn: () => 1` を外さない（NDK は `addExplicitRelay` で足したリレーの割合が NaN になり、一切確かめなくなる）
- 偽の署名のイベントは `event:invalid-sig` で `markForged` / `hideEvent`。送ってきたリレーは `quarantineRelay`（3 回で切る）
- Zap の受領は `zapReceipt.ts` の `readZapReceipt` で読む（`zapInvoiceFromEvent` を直接使わない）
- 画像などの URL は `openUrl.ts` の `isHttpUrl` で確かめてから `<Image>` に渡す
- Zap の LNURL は `ndk.httpFetch`（`wallet.ts` の `zapFetch`）が 10 分おぼえる。請求書の取得（金額つき）はおぼえない
- 開発リレーは `ALLOW_BAD_SIG=1` で署名の壊れたイベントも配る（偽物は本物の置き換え型を消さずに横に置く）。自動の確認はこれで動かす

【要確認】：

- **DM が Amethyst で読めない（2026-10-22 の報告）**：相手に「イベントの通知は来たが、クライアントには届いていない」と言われた。封筒の形は NIP-17 / NIP-59 どおり（kind 14 → kind 13 の封 → kind 1059、NIP-44 v2、時刻は 2 日以内で散らす）で、nostr-tools では開ける。考えられるのは、相手の DM 用リレー（kind 10050）が認証を求めて届かず、別のリレーで通知だけが鳴った（10-15 で直した。**iPhone のアプリを入れ直してから**もう一度）か、相手の Amethyst が since 付きで読んでいて時刻を散らした封筒を取りこぼした。送信済みを押すと届いたリレーが見られるので、相手にそのリレーを確かめてもらう
- 公開リレーで、投稿・DM の「1 つ目が受け取ったら閉じる」が速く感じるか。閉じたあとに届かなかったリレーがあっても気づけるか（いまは丘に出るだけ）
- Zap：起動時のウォレット接続で電池・通信が気にならないか。LNURL を先に取ることで、相手のサーバーに Zap の画面を開いただけで足あとが付く（送らなくても）
- 偽の署名を 3 回送ってきたリレーを切る知らせが、実際の公開リレーで誤って出ないか（出たら、そのリレーがおかしい）

### 10-17. DM の取りこぼし・重さ（2026-10-22）

本人の問い「DM の仕様は適切か」と「サイトがやたら重い（iPhone も）」。内容は README の「DM の取りこぼしを直した・軽くした」。

同じ不具合を作らないための決まり：

- 相手の DM 用リレーは `dmRelayList`（EOSE まで待つ。見つからなければ null、時間切れなら `InboxLookupError`）で調べる。`ndk.fetchEvent` は時間切れと「ない」を区別できないので使わない。時間切れの結果は `inboxCache` に入れない
- 長く続ける購読は、リレーのつなぎ直し（`reconnect.ts` の `onReconnect`）でも作り直す。NDK は socket が戻っても REQ を送り直さない。DM・通知・タイムラインは登録済み。新しく長い購読を作るときも登録する。裏から戻って作り直したときは `markResumed` で間をあける
- 封筒を「処理済み」として端末に保存するのは、復号して中身を見たあとだけ。署名者がないとき（`NoSignerError`）は列に戻して待つ。あとの版で出すかもしれない kind（`LATER_KINDS`）は保存しない
- Web 版のフォントは `public/index.html` の Google Fonts。`useFonts` に Web で TTF を渡さない（1 つ 3.5MB）。`tailwind.config.js` の fontFamily は「同梱の名前、Google の名前」の順（iPhone は先頭だけを使う）。CSP（`vercel.json`）に fonts.googleapis.com と fonts.gstatic.com を許している
- リンクのプレビューは `watchPreview`（出てから 0.4 秒・同時 2 つ）。`fetchPreview` を画面から直接呼ばない
- iPhone 版の SQLite キャッシュは `cachePrune.ts` が 1 日 1 回消す。残すもの（自分・kind 0・3・置き換え型）を増やすときはここを直す
- 公開している Web 版は CSP で `eval` / `new Function` を禁じている（`vercel.json`）。NDK が使う tseep は既定で `new Function` を使うので、`metro.config.js` で Web 版だけ eval を使わない版（`tseep/lib/ee-safe.js`）に差し替えている。新しいライブラリを足したら、Web 版の束ねたファイルに `eval(` や `new Function` が増えていないか確かめる
- 自動の確認（`npm run e2e`）は `vercel.json` と同じヘッダー（CSP など）を付けて配り、CSP の違反を画面のエラーとして数える。前は付けずに確かめていたので、10-16 で CSP を足したときに公開中の Web 版がエラーの画面になったのに気づけなかった（2026-10-22 本人の報告）
- 聞き手の集まり（Set・配列）に知らせを配るときは写しを回す（`[...listeners]`）。聞き手の側で外して付け直すと、そのまま回したときに終わらなくなる（`reconnect.ts` で画面が固まった）

【要確認】：

- Web 版（Vercel）で見出しが丸ゴシックで出るか（出なければ CSP か Google Fonts への通信を確かめる）。初回の転送量が 10MB → 1MB ほどになったか
- iPhone で、15 秒後のキャッシュの掃除で画面が止まらないか（たまっている量による。止まるなら分けて消す）
- 公開リレーで、Wi-Fi と LTE を切り替えたあとに DM が続けて届くか
- 計れていないもの：iPhone 版の「重い」は実機で計っていない。署名の確かめ（JS の secp256k1）が Hermes では遅いので、それでも重ければそこが次の候補

### 10-18. 使うほど重くなる・DM が送れない（2026-10-23）

本人の報告「とにかく途中でクライアントが重くなる。常に軽い動作に」「公開されている nostr クライアントを参考に」「いまだに DM は送れない（相手の DM 用リレーを調べられませんでした）」。内容は README の「使うほど重くならないように」。

参考にしたもの：nostter（SnowCait/nostter）と Rabbit（syusui-s/rabbit）のソースを読んだ。どちらも「描く投稿を 50 件ほどに抑える」「反応・プロフィールの問い合わせをまとめて、閉じる」「届いたものをまとめて画面に書く」で軽さを保っている。

同じ不具合を作らないための決まり：

- **つなぎ直しの知らせ**（`reconnect.ts`）は、使うと決めてつないでいるリレー（`isHeld`・explicitRelayUrls）が切れて戻ったときだけ。NDK はほかの人のリレーを一時的につないで 30 秒で外し、また必要になるとつなぐ。「つながった」だけで知らせると、公開リレーでは 10 秒おきにタイムライン・通知・DM の購読を全部作り直し続ける（10-17 で入れて、使うほど重くなっていた原因）
- **タイムライン**（`useNoteFeed`）は、先頭を見ているあいだ `MAX_EVENTS`（300）を超えたら古い方を落として `KEEP_EVENTS`（150）にする。下まで読んでいるあいだは落とさない。下限（cursorRef）より古いものは持たない
- **反応の数**（`stats.ts`）は、問い合わせを同時に 4 つまで・12 秒で閉じる。数えるだけの反応は端末のキャッシュに残さず読まない（`dontSaveToCache`・`ONLY_RELAY`）。数えておく投稿は 2000 件まで（古いものから、数えた記録ごと忘れる）。引っぱって更新で取り直すのは上の 50 件だけ
- **さかのぼる読み込み・作り直し**は端末のキャッシュを読まない（iPhone 版のキャッシュは until も件数の上限も使わずに全部を読むので、下へ読むほど重くなる）
- **プロフィールのまとめ読み**（`directory.ts`）は、届いたものを 150 ミリ秒ごとにまとめて置き場に入れる（1 件ずつ入れると、そのたびに全員分の Map を作り直す）
- 一覧の画面（NoteList・通知・DM）は、リレーの数ではなく `useAnyRelayConnected`（1 つでもつながっているか）を使う。公開リレーでは一時的なリレーの出入りが多く、数を見ると出入りのたびに一覧ごと描き直す
- **iPhone 版のキャッシュの掃除**（`cachePrune.ts`）：反応・リポスト・Zap は 2 日、投稿は 14 日、30 日読み直していないプロフィールを消す。消すのは別のスレッド（`runAsync`）
- **キーワード通知**は、作り直しのときに検索リレーに聞き直さない（つないで切ってを繰り返さない）。新着の購読だけを作り直す
- **相手の DM 用リレー**（`dmRelayList`）：NDK の自動の探し方に加えて、索引リレー（`METADATA_RELAYS`）とアプリのリレーにも同時に聞く。一覧が 1 つ届いたら 1.2 秒だけ新しい版を待って使う（NDK の「終わり」は半分以上のリレーの返事を待つので、公開リレーでは 6 秒に間に合わないことがあった）。何も届かないときは、2 つ以上（または半分以上）のリレーが「ない」と答えていれば「一覧がない人」、それより少なければ「調べられなかった」
- **長く動かす確認**：`npm run soak`（既定 6 分。`--minutes=15` で長さ、`--idle` で操作なしでホームの先頭に置いたまま、`--profile=ファイル` で最後の 1 分の CPU の使い方を書き出す）。フォロー 30 人が投稿し続け、いいね・返信・DM も届き続けるなかで画面を行き来し、メモリ・画面の部品・聞き手・リレーに開いている購読・忙しさが増え続けていないかを見る。重さに関わる変更をしたら通す
- 自動の確認に「一時的につないで外したリレーがまたつながっても、購読を全部作り直さない」（テスト用リレーが受け取った REQ の数で見る）と「返事をしないリレーが混ざっていても、相手の DM 用リレーを調べて送れる」を足した

【要確認】：

- iPhone で、しばらく使っても重くならないか（確かめたのは Web 版とテスト用リレーだけ。公開リレーの一時的なリレーの出入りは、テスト用リレーで同じ形を作って確かめた）
- DM：kohei さんに送れるか。相手が DM 用リレー（kind 10050）を出していないときは、会話の上に「公開していません」が出て、相手の読み込みリレーへ送る。相手のアプリがそこを読んでいないと届かない
- タイムラインを先頭で長く見ていると、古い投稿は 150 件より下が消えて、下へスクロールしたときに取り直す。取り直しの待ちが気にならないか

### 10-19. 前の DM が出てこない・DM をもっと早く送る（2026-10-23）

本人の報告「以前にあった DM が出てこない」「DM がまだ送れない。既存のクライアントの DM まわりを参考に、より早く軽く送れるように」。内容は README の「前の DM が出てこない・DM をもっと早く送る」。

参考にしたもの：Coracle の土台の welshman（coracle-social/welshman）の NIP-17 の送り方（`packages/app/src/plugins/wraps.ts`・`messagingRelayLists.ts`）。相手の kind 10050 は手元に覚えておいて送るときはそれを使い、相手ごと（自分を含む）に包んで並べて送る。nostter と Rabbit には NIP-17 の DM はなかった。

同じ不具合を作らないための決まり：

- **自分の DM 用リレーを読む**（`subscribeDms`）：端末に覚えている一覧（`rememberedInbox`）からすぐ読み始める。調べた一覧は前の分に足して 12 個まで覚え、変えたあとも前のリレーを読み続ける。調べられなかったら 20 秒・40 秒あとに調べ直す。調べ終わるまで読まない形に戻さない（失敗すると一度も読まず、前の DM が丸ごと出てこなかった）
- **相手の DM 用リレー**（`inboxRelays`）：調べた結果は端末にも覚える（`noroshi.dm.peerInbox.v1`、200 人まで）。送るときは覚えているものをすぐ使い、10 分より古ければ裏で調べ直す。送り直し（`fresh`）だけは調べてから送る。ログアウトで消す
- **送る順番**（`deliver`）：相手宛てを包んで、すぐ送り出す。自分宛ての控えはそのあとで包んで裏で送る。署名アプリ・ブラウザ拡張に同時に 2 つは頼まない
- **最初から読み直す**（`rereadAllDms`）：「読んだ」の記録だけを消して、届いている封筒を全部開き直す。以前の版で、開かないまま「読んだ」と記録された DM を取り戻すためのもの。DM の一覧の下に出し、押すと確認を出す（署名アプリに復号の確認が DM の数だけ出ることがある）
- 自動の確認に「開き直しても前の DM が出る」「DM 用リレーを変えたあとも前のリレーの DM を読める」「最初から読み直すで取り戻せる」を足した。あとの 2 つは直す前のコードで失敗した

【要確認】：

- 前の DM が出てこないときは、DM の一覧のいちばん下の「前の DM が見つからないとき：最初から読み直す」を押して出るか（ブラウザ拡張・Clave で、確認がたくさん出ることがある）
- kohei さんへの DM が送れるか。送れないときは、吹き出しの下に出る文（「〜に届きませんでした」「認証を求めましたが」「調べられませんでした」など）を知らせてほしい
- 2 通目からは、押してから「送信済み」までが速くなったか

### 10-20. Mac アプリ（2026-10-23）

本人の依頼「Mac のアプリとして、まずは自分が使えるように」。出した 3 案（Safari の Dock に追加／iPhone 版を Mac で動かす／Electron で包む）から、本人が Electron を選び、計画（Web 版を同梱・Touch ID で守る・自分の Mac で作る）を承認した。手順は README の 3-3 章。

- 置き場所は `desktop/`（`server/` と同じく別の package.json）。足したのは electron 45・electron-builder 26（どちらも MIT）。iPhone 版・Web 版の依存関係には入れていない
- `desktop/main.js`：Web 版（`desktop/app`、`build-web.mjs` が作る）を `app://noroshi` で配る（ファイルがない URL は index.html）。CSP は `build-web.mjs` が `vercel.json` から `app/csp.txt` に書き出したもの。読めなければ `default-src 'none'`
- `desktop/preload.js` の `window.noroshiDesktop` だけが画面からの窓口（鍵・Dock の数・通知・通知を押したときの画面）。Web 版は `src/lib/desktop.ts` の `desktop()` / `isDesktop()` で見る。窓口を増やすときは、画面から Node.js を使える形にしない（contextIsolation・sandbox・nodeIntegration: false を外さない）
- **鍵**：`biometricSigner.web.ts` の Mac 版の分岐。秘密鍵は main 側で `safeStorage` で暗号化して `userData/keys/<公開鍵>.bin` に置く（暗号化の鍵は Mac のキーチェーン）。取り出すときに Touch ID（`systemPreferences.promptTouchID`。Touch ID のない Mac ではキーチェーンの守りだけ）。署名者の保存（NDK のセッション）には公開鍵だけを書く（型 `noroshi-desktop-key`）。10 分以上アプリを隠していたら手放す。`safeStorage` が使えないときは保存しない（平文で置かない）。公開鍵は 64 桁の 16 進数だけ受け付ける（ファイル名に使うため）
- 4 章の「Web 版で nsec を残すときは ncryptsec だけ」はブラウザの Web 版の決まり。Mac 版はキーチェーンで守るので、iPhone 版（Keychain＋Face ID）と同じ扱いにした
- ログイン画面：Mac 版ではブラウザ拡張を出さず、「Mac に保存」（パスワード欄なし）を出す（`login.tsx` の `withExtension` / `withPassword`）
- `DesktopIntegration`（`_layout.tsx` で Mac 版のときだけ置く）：Dock の数＝通知の新着＋DM の未読。見ていないあいだ（`document.hasFocus()` が false か隠れている）に増えたら Mac の通知。設定の「通知」の切り替えに従う。DM の本文は出さない
- リンク：アプリの中にほかのサイトを開かない（`setWindowOpenHandler`・`will-navigate`）。外で開くのは http(s)・lightning・mailto・nostrconnect だけ（Web 版の `openUrl` と同じ）
- 許可の求め：通知とクリップボードへの書き込みだけ許す
- 自動の確認：`npm run e2e:desktop`（`scripts/e2e/desktop.mjs`、Playwright の Electron）。Linux ではキーチェーンがないので、テストのときだけ `NOROSHI_TEST_BASIC_KEYS=1` で Chromium の basic の保存を使う（Mac では使わない）。保存先は毎回 `NOROSHI_USER_DATA` でまっさらにする
- 署名：Apple の署名はしない。Apple シリコンは署名のまったくないアプリを開かないので、`mac.identity` を `"-"`（自分用の署名、ad-hoc）にしている。`null` に戻さない
- 1 つの `.app` に Apple シリコンと Intel をまとめる（`--universal`）のは Mac の上でしかできない。Linux では `--mac dir --arm64` までは組み立てられる（確かめた：アイコンは icon.icns に変換される）
- アイコン：`scripts/make-mac-icon.mjs` が `assets/icon/noroshi-square.svg` から `desktop/icons/icon.png`（Apple の形、1024 四方）を作る

【要確認】：

- Mac で `npm run mac` が通り、`.dmg` から入れて「右クリック → 開く」で起動できるか（作業環境は Linux なので、`.app` を作る・開く確認はできていない）
- Touch ID：「Mac に保存」でログインしたあと、開き直して最初の署名で Touch ID が出るか。Touch ID のない Mac では、キーチェーンの確認なしで使えるか
- Mac の通知：ほかのアプリを見ているあいだに DM・返信が届くと通知が出るか、押すとその画面が開くか（初回に通知の許可を聞かれる）
- Dock の数が、読んだら減るか

---

## 付録A 画面の見本（HTML）

> 2026-10-20 のデザインの作り直し（10-3 章）で、この見本は使わなくなった。経緯として残している。

5画面の見本です。390×844（iPhoneの画面サイズ）のHTMLで、ブラウザで開けばそのまま見た目を確認できます。React Nativeでこの見た目を再現してください。HTMLをそのまま使うのではなく、7章のトークンと部品として作り直すこと。

- 投稿・名前・数字はすべて仮のサンプル
- 最上部の44pxの空白はiPhoneのステータスバーの領域（アプリ側では SafeArea で扱う）
- `₿`・`⚡`・`♥`・`↩`・`⟲` などの記号は仮。アイコンライブラリ（無料のピクセル風アイコンなど）に置き換えてよい


### A-1 ホーム（Feed）

```html
<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>Sats-OS nostr ホーム</title>
<link href="https://fonts.googleapis.com/css2?family=Jacquard+12&amp;family=DotGothic16&amp;display=swap" rel="stylesheet">
<style>
body{margin:0;background:#0c0906}
a{color:#f7931a}a:hover{color:#f3e3c3}
</style>
</head>
<body>
<div style="width: 390px; height: 844px; box-sizing: border-box; background: #120e09; box-shadow: inset 0 0 140px rgba(0,0,0,0.85); color: #f3e3c3; font-family: 'DotGothic16', monospace; display: flex; flex-direction: column; overflow: hidden; position: relative; padding-top: 44px">

<div aria-hidden="true" style="position: absolute; inset: 0; pointer-events: none; z-index: 5; background: repeating-linear-gradient(0deg, rgba(0,0,0,0.22) 0px, rgba(0,0,0,0.22) 1px, transparent 1px, transparent 3px)"></div>

<div style="height: 36px; flex: none; display: flex; justify-content: space-between; align-items: center; padding: 0 14px; background: #0c0906; border-bottom: 2px solid #f7931a">
<div style="display: flex; align-items: baseline; gap: 6px">
<span style="font-family: 'Jacquard 12', serif; font-size: 26px; line-height: 1; color: #f7931a">₿</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 22px; line-height: 1">Sats-OS</span>
<span style="font-size: 12px; color: #9a7a52">/ nostr</span>
</div>
<div style="display: flex; align-items: center; gap: 6px; font-size: 13px">
<span aria-hidden="true" style="width: 8px; height: 8px; background: #f7931a; box-shadow: 0 0 6px #f7931a"></span>969,834
</div>
</div>

<div style="height: 30px; flex: none; display: flex; justify-content: space-between; align-items: center; padding: 0 14px; font-size: 12px; color: #9a7a52">
<span>~/nostr / <span style="color: #f3e3c3">home.feed</span></span>
<span>3 relays</span>
</div>

<section aria-label="タイムライン" style="flex: 1; min-height: 0; margin: 4px 18px 18px 12px; border: 3px solid #f7931a; box-shadow: 6px 6px 0 #d9481c; background: #120e09; display: flex; flex-direction: column; position: relative">

<svg aria-hidden="true" width="36" height="30" viewBox="0 0 12 10" shape-rendering="crispEdges" style="position: absolute; top: -33px; right: 26px"><rect x="3" y="0" width="6" height="1" fill="#f7931a"></rect><rect x="2" y="1" width="8" height="1" fill="#f7931a"></rect><rect x="1" y="2" width="10" height="4" fill="#f7931a"></rect><rect x="2" y="6" width="8" height="1" fill="#f7931a"></rect><rect x="3" y="7" width="6" height="1" fill="#f7931a"></rect><rect x="3" y="2" width="1" height="2" fill="#120e09"></rect><rect x="8" y="2" width="1" height="2" fill="#120e09"></rect><rect x="5" y="5" width="2" height="1" fill="#120e09"></rect><rect x="3" y="8" width="1" height="1" fill="#f7931a"></rect><rect x="8" y="8" width="1" height="1" fill="#f7931a"></rect><rect x="2" y="9" width="2" height="1" fill="#f7931a"></rect><rect x="8" y="9" width="2" height="1" fill="#f7931a"></rect></svg>

<div style="height: 30px; flex: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: center; padding: 0 10px; border-bottom: 3px solid #f7931a; font-size: 12px">
<span style="color: #d9481c">● live</span>
<span style="text-align: center; font-size: 14px">home.feed</span>
<span style="text-align: right; color: #9a7a52; letter-spacing: 0.3em">−＋×</span>
</div>

<nav aria-label="フィード切り替え" style="display: flex; gap: 6px; padding: 10px; border-bottom: 1px dashed #5a4020">
<button style="height: 32px; padding: 0 10px; border: 2px solid #f7931a; background: #f7931a; color: #120e09; font-family: inherit; font-size: 13px">フォロー</button>
<button style="height: 32px; padding: 0 10px; border: 2px solid #5a4020; background: transparent; color: #f3e3c3; font-family: inherit; font-size: 13px">₿トピック</button>
<button style="height: 32px; padding: 0 10px; border: 2px solid #5a4020; background: transparent; color: #f3e3c3; font-family: inherit; font-size: 13px">日本語</button>
<button style="height: 32px; padding: 0 10px; border: 2px solid #5a4020; background: transparent; color: #f3e3c3; font-family: inherit; font-size: 13px">TBB</button>
</nav>

<div style="flex: 1; overflow: hidden">

<article style="padding: 12px; border-bottom: 1px dashed #5a4020; display: flex; flex-direction: column; gap: 6px">
<div style="display: flex; gap: 8px; align-items: baseline">
<span style="color: #f7931a; font-size: 15px">hodler_mika</span>
<span style="font-size: 11px; color: #9a7a52">npub1x8…k2q · 3m</span>
</div>
<p style="margin: 0; font-size: 14px; line-height: 1.65">今夜は四谷でハードウェアウォレットの勉強会。セルフカストディ始めたい人ぜひ。</p>
<div style="display: flex; gap: 18px; font-size: 12px; color: #9a7a52">
<span>↩ 4</span><span>⟲ 2</span><span style="color: #f3e3c3">♥ 18</span><span style="color: #f7931a">⚡ 2,100</span>
</div>
</article>

<article style="padding: 12px; border-bottom: 1px dashed #5a4020; display: flex; flex-direction: column; gap: 6px">
<div style="display: flex; gap: 8px; align-items: baseline">
<span style="color: #f7931a; font-size: 15px">lnとむ</span>
<span style="font-size: 11px; color: #9a7a52">npub1q4…7vd · 12m</span>
</div>
<p style="margin: 0; font-size: 14px; line-height: 1.65">ノードのチャネル整理完了。手数料の設定ちょっと見直した。</p>
<div style="height: 110px; border: 2px solid #5a4020; background: #2a1d10; display: flex; align-items: center; justify-content: center; font-size: 12px; color: #9a7a52">[ image.png ]</div>
<div style="display: flex; gap: 18px; font-size: 12px; color: #9a7a52">
<span>↩ 1</span><span>⟲ 0</span><span>♥ 7</span><span>⚡ 500</span>
</div>
</article>

<article style="padding: 12px; display: flex; flex-direction: column; gap: 6px">
<div style="display: flex; gap: 8px; align-items: baseline">
<span style="color: #f7931a; font-size: 15px">ノード太郎</span>
<span style="font-size: 11px; color: #9a7a52">npub1m2…a9c · 40m</span>
</div>
<p style="margin: 0; font-size: 14px; line-height: 1.65">リレーを日本向けに絞ったらタイムラインがだいぶ快適になった。</p>
</article>

</div>

<a href="#" style="position: absolute; right: 12px; bottom: 12px; height: 40px; padding: 0 14px; display: flex; align-items: center; gap: 6px; background: #f7931a; color: #120e09; text-decoration: none; font-size: 14px; box-shadow: 4px 4px 0 #7e2a16">＋ new.note</a>
</section>

<nav aria-label="メインメニュー" style="height: 92px; flex: none; box-sizing: border-box; padding-bottom: 22px; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-top: 2px solid #f7931a; background: #0c0906">
<a href="Main.dc.html" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; background: #f7931a; color: #120e09; text-decoration: none">
<span style="font-size: 11px">01</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">Feed</span>
<span style="font-size: 10px">ホーム</span>
</a>
<a href="DMList.dc.html" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; color: #f3e3c3; text-decoration: none; border-left: 1px solid #5a4020">
<span style="font-size: 11px; color: #d9481c">02 <span style="color: #f3e3c3; background: #d9481c; padding: 0 4px">2</span></span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">DM</span>
<span style="font-size: 10px; color: #9a7a52">メッセージ</span>
</a>
<a href="Notifications.dc.html" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; color: #f3e3c3; text-decoration: none; border-left: 1px solid #5a4020">
<span style="font-size: 11px; color: #d9481c">03 <span style="color: #f3e3c3; background: #d9481c; padding: 0 4px">5</span></span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">Alerts</span>
<span style="font-size: 10px; color: #9a7a52">通知</span>
</a>
<a href="#" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; color: #f3e3c3; text-decoration: none; border-left: 1px solid #5a4020">
<span style="font-size: 11px; color: #d9481c">04</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">Me</span>
<span style="font-size: 10px; color: #9a7a52">プロフィール</span>
</a>
</nav>

</div>
</body>
</html>
```

### A-2 通知（Alerts）

```html
<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>Sats-OS nostr 通知</title>
<link href="https://fonts.googleapis.com/css2?family=Jacquard+12&amp;family=DotGothic16&amp;display=swap" rel="stylesheet">
<style>
body{margin:0;background:#0c0906}
a{color:#f7931a}a:hover{color:#f3e3c3}
</style>
</head>
<body>
<div style="width: 390px; height: 844px; box-sizing: border-box; background: #120e09; box-shadow: inset 0 0 140px rgba(0,0,0,0.85); color: #f3e3c3; font-family: 'DotGothic16', monospace; display: flex; flex-direction: column; overflow: hidden; position: relative; padding-top: 44px">

<div aria-hidden="true" style="position: absolute; inset: 0; pointer-events: none; z-index: 5; background: repeating-linear-gradient(0deg, rgba(0,0,0,0.22) 0px, rgba(0,0,0,0.22) 1px, transparent 1px, transparent 3px)"></div>

<div style="height: 36px; flex: none; display: flex; justify-content: space-between; align-items: center; padding: 0 14px; background: #0c0906; border-bottom: 2px solid #f7931a">
<div style="display: flex; align-items: baseline; gap: 6px">
<span style="font-family: 'Jacquard 12', serif; font-size: 26px; line-height: 1; color: #f7931a">₿</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 22px; line-height: 1">Sats-OS</span>
<span style="font-size: 12px; color: #9a7a52">/ nostr</span>
</div>
<div style="display: flex; align-items: center; gap: 6px; font-size: 13px">
<span aria-hidden="true" style="width: 8px; height: 8px; background: #f7931a; box-shadow: 0 0 6px #f7931a"></span>969,834
</div>
</div>

<div style="height: 30px; flex: none; display: flex; justify-content: space-between; align-items: center; padding: 0 14px; font-size: 12px; color: #9a7a52">
<span>~/nostr / <span style="color: #f3e3c3">alerts.log</span></span>
<span>ESC — Feed</span>
</div>

<section aria-label="通知" style="flex: 1; min-height: 0; margin: 4px 18px 18px 12px; border: 3px solid #f7931a; box-shadow: 6px 6px 0 #d9481c; background: #120e09; display: flex; flex-direction: column">

<div style="height: 30px; flex: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: center; padding: 0 10px; border-bottom: 3px solid #f7931a; font-size: 12px">
<span style="color: #d9481c">⚡ 5 new</span>
<span style="text-align: center; font-size: 14px">alerts.log</span>
<span style="text-align: right; color: #9a7a52; letter-spacing: 0.3em">−＋×</span>
</div>

<div style="display: flex; align-items: flex-end; justify-content: space-between; padding: 12px 12px 8px">
<h1 style="margin: 0; font-family: 'Jacquard 12', serif; font-weight: 400; font-size: 52px; line-height: 0.85; text-shadow: 4px 4px 0 #7e2a16">Alerts</h1>
<span style="font-size: 12px; color: #9a7a52; padding-bottom: 4px">通知</span>
</div>

<nav aria-label="通知の種類" style="display: flex; gap: 6px; padding: 0 12px 10px; border-bottom: 1px dashed #5a4020">
<button style="height: 30px; padding: 0 10px; border: 2px solid #f7931a; background: #f7931a; color: #120e09; font-family: inherit; font-size: 12px">ALL</button>
<button style="height: 30px; padding: 0 10px; border: 2px solid #5a4020; background: transparent; color: #f3e3c3; font-family: inherit; font-size: 12px">LIKE</button>
<button style="height: 30px; padding: 0 10px; border: 2px solid #5a4020; background: transparent; color: #f3e3c3; font-family: inherit; font-size: 12px">REPLY</button>
<button style="height: 30px; padding: 0 10px; border: 2px solid #5a4020; background: transparent; color: #f3e3c3; font-family: inherit; font-size: 12px">ZAP</button>
</nav>

<div style="flex: 1; overflow: hidden; padding: 4px 0">

<div style="display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-bottom: 1px dashed #5a4020; background: #2a1d10">
<div style="display: flex; gap: 8px; align-items: center; font-size: 11px">
<span style="background: #f7931a; color: #120e09; padding: 1px 6px">ZAP</span>
<span style="color: #9a7a52">19:07</span>
</div>
<p style="margin: 0; font-size: 14px; line-height: 1.6"><span style="color: #f7931a">lnとむ</span> から <span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 1; color: #f7931a; text-shadow: 2px 2px 0 #7e2a16">2,100</span> sats</p>
<p style="margin: 0; font-size: 12px; color: #9a7a52">「勉強会の資料ありがとう！」</p>
</div>

<div style="display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-bottom: 1px dashed #5a4020; background: #2a1d10">
<div style="display: flex; gap: 8px; align-items: center; font-size: 11px">
<span style="border: 1px solid #d9481c; color: #d9481c; padding: 0 5px">LIKE ×3</span>
<span style="color: #9a7a52">18:54</span>
</div>
<p style="margin: 0; font-size: 14px; line-height: 1.6"><span style="color: #f7931a">hodler_mika</span>、<span style="color: #f7931a">ノード太郎</span> ほか1人がいいね</p>
<p style="margin: 0; font-size: 12px; color: #9a7a52">「今夜は四谷でハードウェアウォレットの勉強会…」</p>
</div>

<div style="display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-bottom: 1px dashed #5a4020">
<div style="display: flex; gap: 8px; align-items: center; font-size: 11px">
<span style="border: 1px solid #f3e3c3; padding: 0 5px">REPLY</span>
<span style="color: #9a7a52">18:12</span>
</div>
<p style="margin: 0; font-size: 14px; line-height: 1.6"><span style="color: #f7931a">ノード太郎</span>：参加します！初心者でも大丈夫ですか？</p>
</div>

<div style="display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-bottom: 1px dashed #5a4020">
<div style="display: flex; gap: 8px; align-items: center; font-size: 11px">
<span style="border: 1px solid #9a7a52; color: #9a7a52; padding: 0 5px">REPOST</span>
<span style="color: #9a7a52">昨日</span>
</div>
<p style="margin: 0; font-size: 14px; line-height: 1.6"><span style="color: #f7931a">hodler_mika</span> がリポスト</p>
<p style="margin: 0; font-size: 12px; color: #9a7a52">「TBBカフェ、来週オープンです」</p>
</div>

<div style="display: flex; flex-direction: column; gap: 4px; padding: 10px 12px">
<div style="display: flex; gap: 8px; align-items: center; font-size: 11px">
<span style="border: 1px solid #9a7a52; color: #9a7a52; padding: 0 5px">MENTION</span>
<span style="color: #9a7a52">昨日</span>
</div>
<p style="margin: 0; font-size: 14px; line-height: 1.6"><span style="color: #f7931a">サトコ</span>：@ましゅ〜 次のTERAKOYA++いつですか？</p>
</div>

</div>
</section>

<nav aria-label="メインメニュー" style="height: 92px; flex: none; box-sizing: border-box; padding-bottom: 22px; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-top: 2px solid #f7931a; background: #0c0906">
<a href="Main.dc.html" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; color: #f3e3c3; text-decoration: none">
<span style="font-size: 11px; color: #d9481c">01</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">Feed</span>
<span style="font-size: 10px; color: #9a7a52">ホーム</span>
</a>
<a href="DMList.dc.html" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; color: #f3e3c3; text-decoration: none; border-left: 1px solid #5a4020">
<span style="font-size: 11px; color: #d9481c">02 <span style="color: #f3e3c3; background: #d9481c; padding: 0 4px">2</span></span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">DM</span>
<span style="font-size: 10px; color: #9a7a52">メッセージ</span>
</a>
<a href="Notifications.dc.html" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; background: #f7931a; color: #120e09; text-decoration: none">
<span style="font-size: 11px">03</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">Alerts</span>
<span style="font-size: 10px">通知</span>
</a>
<a href="#" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; color: #f3e3c3; text-decoration: none; border-left: 1px solid #5a4020">
<span style="font-size: 11px; color: #d9481c">04</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">Me</span>
<span style="font-size: 10px; color: #9a7a52">プロフィール</span>
</a>
</nav>

</div>
</body>
</html>
```

### A-3 DM一覧

```html
<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>Sats-OS nostr DM一覧</title>
<link href="https://fonts.googleapis.com/css2?family=Jacquard+12&amp;family=DotGothic16&amp;display=swap" rel="stylesheet">
<style>
body{margin:0;background:#0c0906}
a{color:#f7931a}a:hover{color:#f3e3c3}
</style>
</head>
<body>
<div style="width: 390px; height: 844px; box-sizing: border-box; background: #120e09; box-shadow: inset 0 0 140px rgba(0,0,0,0.85); color: #f3e3c3; font-family: 'DotGothic16', monospace; display: flex; flex-direction: column; overflow: hidden; position: relative; padding-top: 44px">

<div aria-hidden="true" style="position: absolute; inset: 0; pointer-events: none; z-index: 5; background: repeating-linear-gradient(0deg, rgba(0,0,0,0.22) 0px, rgba(0,0,0,0.22) 1px, transparent 1px, transparent 3px)"></div>

<div style="height: 36px; flex: none; display: flex; justify-content: space-between; align-items: center; padding: 0 14px; background: #0c0906; border-bottom: 2px solid #f7931a">
<div style="display: flex; align-items: baseline; gap: 6px">
<span style="font-family: 'Jacquard 12', serif; font-size: 26px; line-height: 1; color: #f7931a">₿</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 22px; line-height: 1">Sats-OS</span>
<span style="font-size: 12px; color: #9a7a52">/ nostr</span>
</div>
<div style="display: flex; align-items: center; gap: 6px; font-size: 13px">
<span aria-hidden="true" style="width: 8px; height: 8px; background: #f7931a; box-shadow: 0 0 6px #f7931a"></span>969,834
</div>
</div>

<div style="height: 30px; flex: none; display: flex; justify-content: space-between; align-items: center; padding: 0 14px; font-size: 12px; color: #9a7a52">
<span>~/nostr / <span style="color: #f3e3c3">dm.enc</span></span>
<span>ESC — Feed</span>
</div>

<section aria-label="DM一覧" style="flex: 1; min-height: 0; margin: 4px 18px 18px 12px; border: 3px solid #f7931a; box-shadow: 6px 6px 0 #d9481c; background: #120e09; display: flex; flex-direction: column">

<div style="height: 30px; flex: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: center; padding: 0 10px; border-bottom: 3px solid #f7931a; font-size: 12px">
<span style="color: #d9481c">■ NIP-17</span>
<span style="text-align: center; font-size: 14px">dm.enc</span>
<span style="text-align: right; color: #9a7a52; letter-spacing: 0.3em">−＋×</span>
</div>

<div style="display: flex; align-items: flex-end; justify-content: space-between; padding: 12px 12px 6px">
<h1 style="margin: 0; font-family: 'Jacquard 12', serif; font-weight: 400; font-size: 52px; line-height: 0.85; text-shadow: 4px 4px 0 #7e2a16">Messages</h1>
<a href="#" aria-label="新しいメッセージ" style="height: 34px; padding: 0 10px; display: flex; align-items: center; border: 2px solid #f7931a; color: #f7931a; text-decoration: none; font-size: 13px">＋ new</a>
</div>
<p style="margin: 0; padding: 0 12px 10px; font-size: 11px; line-height: 1.6; color: #9a7a52; border-bottom: 1px dashed #5a4020">暗号化済み。本文はこの端末の中でだけ復号されます</p>

<div style="flex: 1; overflow: hidden">

<a href="DMChat.dc.html" style="display: flex; flex-direction: column; gap: 4px; padding: 12px; border-bottom: 1px dashed #5a4020; color: #f3e3c3; text-decoration: none; background: #2a1d10">
<div style="display: flex; justify-content: space-between; align-items: baseline">
<span style="color: #f7931a; font-size: 15px">▶ hodler_mika</span>
<span style="font-size: 11px; color: #d9481c">2m · <span style="background: #d9481c; color: #f3e3c3; padding: 0 5px">1</span></span>
</div>
<span style="font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">了解です！じゃあ19時に四谷で</span>
</a>

<a href="DMChat.dc.html" style="display: flex; flex-direction: column; gap: 4px; padding: 12px; border-bottom: 1px dashed #5a4020; color: #f3e3c3; text-decoration: none; background: #2a1d10">
<div style="display: flex; justify-content: space-between; align-items: baseline">
<span style="color: #f7931a; font-size: 15px">▶ サトコ</span>
<span style="font-size: 11px; color: #d9481c">25m · <span style="background: #d9481c; color: #f3e3c3; padding: 0 5px">1</span></span>
</div>
<span style="font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">資料のリンク送ってもらえますか？</span>
</a>

<a href="DMChat.dc.html" style="display: flex; flex-direction: column; gap: 4px; padding: 12px; border-bottom: 1px dashed #5a4020; color: #f3e3c3; text-decoration: none">
<div style="display: flex; justify-content: space-between; align-items: baseline">
<span style="font-size: 15px">lnとむ</span>
<span style="font-size: 11px; color: #9a7a52">昨日</span>
</div>
<span style="font-size: 13px; color: #9a7a52; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">you: チャネル開けました、ありがとう</span>
</a>

<a href="DMChat.dc.html" style="display: flex; flex-direction: column; gap: 4px; padding: 12px; color: #f3e3c3; text-decoration: none">
<div style="display: flex; justify-content: space-between; align-items: baseline">
<span style="font-size: 15px">ノード太郎</span>
<span style="font-size: 11px; color: #9a7a52">10/16</span>
</div>
<div style="display: flex; gap: 6px; align-items: center">
<span style="font-size: 10px; border: 1px solid #9a7a52; color: #9a7a52; padding: 0 4px; flex: none">NIP-04 旧形式</span>
<span style="font-size: 13px; color: #9a7a52; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">また今度リレーの話しましょう</span>
</div>
</a>

</div>
</section>

<nav aria-label="メインメニュー" style="height: 92px; flex: none; box-sizing: border-box; padding-bottom: 22px; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-top: 2px solid #f7931a; background: #0c0906">
<a href="Main.dc.html" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; color: #f3e3c3; text-decoration: none">
<span style="font-size: 11px; color: #d9481c">01</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">Feed</span>
<span style="font-size: 10px; color: #9a7a52">ホーム</span>
</a>
<a href="DMList.dc.html" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; background: #f7931a; color: #120e09; text-decoration: none">
<span style="font-size: 11px">02</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">DM</span>
<span style="font-size: 10px">メッセージ</span>
</a>
<a href="Notifications.dc.html" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; color: #f3e3c3; text-decoration: none; border-left: 1px solid #5a4020">
<span style="font-size: 11px; color: #d9481c">03 <span style="color: #f3e3c3; background: #d9481c; padding: 0 4px">5</span></span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">Alerts</span>
<span style="font-size: 10px; color: #9a7a52">通知</span>
</a>
<a href="#" style="display: flex; flex-direction: column; gap: 1px; padding: 8px 10px; color: #f3e3c3; text-decoration: none; border-left: 1px solid #5a4020">
<span style="font-size: 11px; color: #d9481c">04</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 24px; line-height: 0.95">Me</span>
<span style="font-size: 10px; color: #9a7a52">プロフィール</span>
</a>
</nav>

</div>
</body>
</html>
```

### A-4 DM会話

```html
<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>Sats-OS nostr DM会話</title>
<link href="https://fonts.googleapis.com/css2?family=Jacquard+12&amp;family=DotGothic16&amp;display=swap" rel="stylesheet">
<style>
body{margin:0;background:#0c0906}
a{color:#f7931a}a:hover{color:#f3e3c3}
</style>
</head>
<body>
<div style="width: 390px; height: 844px; box-sizing: border-box; background: #120e09; box-shadow: inset 0 0 140px rgba(0,0,0,0.85); color: #f3e3c3; font-family: 'DotGothic16', monospace; display: flex; flex-direction: column; overflow: hidden; position: relative; padding-top: 44px">

<div aria-hidden="true" style="position: absolute; inset: 0; pointer-events: none; z-index: 5; background: repeating-linear-gradient(0deg, rgba(0,0,0,0.22) 0px, rgba(0,0,0,0.22) 1px, transparent 1px, transparent 3px)"></div>

<div style="height: 36px; flex: none; display: flex; justify-content: space-between; align-items: center; padding: 0 14px; background: #0c0906; border-bottom: 2px solid #f7931a">
<div style="display: flex; align-items: baseline; gap: 6px">
<span style="font-family: 'Jacquard 12', serif; font-size: 26px; line-height: 1; color: #f7931a">₿</span>
<span style="font-family: 'Jacquard 12', serif; font-size: 22px; line-height: 1">Sats-OS</span>
<span style="font-size: 12px; color: #9a7a52">/ nostr</span>
</div>
<div style="display: flex; align-items: center; gap: 6px; font-size: 13px">
<span aria-hidden="true" style="width: 8px; height: 8px; background: #f7931a; box-shadow: 0 0 6px #f7931a"></span>969,834
</div>
</div>

<div style="height: 30px; flex: none; display: flex; justify-content: space-between; align-items: center; padding: 0 14px; font-size: 12px; color: #9a7a52">
<span>~/nostr / dm.enc / <span style="color: #f3e3c3">hodler_mika</span></span>
<a href="DMList.dc.html" style="color: #9a7a52; text-decoration: none">ESC — 一覧</a>
</div>

<section aria-label="hodler_mikaとの会話" style="flex: 1; min-height: 0; margin: 4px 18px 18px 12px; border: 3px solid #f7931a; box-shadow: 6px 6px 0 #d9481c; background: #120e09; display: flex; flex-direction: column">

<div style="height: 30px; flex: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: center; padding: 0 10px; border-bottom: 3px solid #f7931a; font-size: 12px">
<span style="color: #d9481c">■ encrypted</span>
<span style="text-align: center; font-size: 14px">hodler_mika</span>
<span style="text-align: right; color: #9a7a52; letter-spacing: 0.3em">−＋×</span>
</div>

<div style="flex: 1; overflow: hidden; padding: 14px 12px; display: flex; flex-direction: column; gap: 12px; justify-content: flex-end">
<div style="align-self: center; font-size: 11px; color: #9a7a52">── 2026.10.19 ──</div>

<div style="align-self: flex-start; max-width: 80%; display: flex; flex-direction: column; gap: 3px">
<span style="font-size: 11px; color: #9a7a52">mika · 18:02</span>
<div style="border: 2px solid #5a4020; background: #2a1d10; padding: 8px 10px; font-size: 14px; line-height: 1.6">今日の勉強会、何時からでしたっけ？</div>
</div>

<div style="align-self: flex-end; max-width: 80%; display: flex; flex-direction: column; gap: 3px; align-items: flex-end">
<span style="font-size: 11px; color: #9a7a52">you · 18:05</span>
<div style="background: #f7931a; color: #120e09; padding: 8px 10px; font-size: 14px; line-height: 1.6; box-shadow: 4px 4px 0 #7e2a16">19時からです！ハードウェアウォレットあれば持ってきてください</div>
</div>

<div style="align-self: flex-start; max-width: 80%; display: flex; flex-direction: column; gap: 3px">
<span style="font-size: 11px; color: #9a7a52">mika · 18:07</span>
<div style="border: 2px solid #5a4020; background: #2a1d10; padding: 8px 10px; font-size: 14px; line-height: 1.6">了解です！じゃあ19時に四谷で</div>
</div>
</div>

<form style="flex: none; display: flex; gap: 8px; padding: 10px; border-top: 3px solid #f7931a">
<label style="flex: 1; display: flex; align-items: center; gap: 6px; height: 44px; padding: 0 10px; border: 2px solid #5a4020; background: #0c0906">
<span aria-hidden="true" style="color: #f7931a">&gt;</span>
<span style="position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0)">メッセージ</span>
<input type="text" placeholder="message_" style="flex: 1; min-width: 0; border: 0; background: transparent; color: #f3e3c3; font-family: inherit; font-size: 14px; outline: none">
</label>
<button type="button" aria-label="Zapを送る" style="width: 44px; height: 44px; border: 2px solid #f7931a; background: transparent; color: #f7931a; font-family: inherit; font-size: 18px; padding: 0">⚡</button>
<button type="button" style="height: 44px; padding: 0 12px; border: 0; background: #f7931a; color: #120e09; font-family: inherit; font-size: 14px; box-shadow: 4px 4px 0 #7e2a16">send</button>
</form>
</section>

</div>
</body>
</html>
```

### A-5 プッシュ通知（ロック画面）

```html
<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>プッシュ通知 ロック画面</title>
<link href="https://fonts.googleapis.com/css2?family=Jacquard+12&amp;family=DotGothic16&amp;display=swap" rel="stylesheet">
<style>
body{margin:0;background:#0c0906}
a{color:#f7931a}a:hover{color:#f3e3c3}
</style>
</head>
<body>
<div style="width: 390px; height: 844px; box-sizing: border-box; background: #120e09; box-shadow: inset 0 0 160px rgba(0,0,0,0.9); color: #f3e3c3; display: flex; flex-direction: column; align-items: center; padding: 92px 12px 0; overflow: hidden; position: relative">

<div aria-hidden="true" style="position: absolute; inset: 0; pointer-events: none; background: repeating-linear-gradient(0deg, rgba(0,0,0,0.22) 0px, rgba(0,0,0,0.22) 1px, transparent 1px, transparent 3px)"></div>

<div style="font-family: 'DotGothic16', monospace; font-size: 15px; color: #9a7a52; position: relative">10月19日 月曜日 · block 969,834</div>
<div style="font-family: 'Jacquard 12', serif; font-size: 112px; line-height: 0.9; color: #f7931a; text-shadow: 6px 6px 0 #7e2a16; padding-bottom: 36px; position: relative">19:12</div>

<section aria-label="通知" style="width: 100%; display: flex; flex-direction: column; gap: 10px; position: relative; font-family: -apple-system, 'Hiragino Sans', sans-serif">

<div style="display: flex; gap: 12px; padding: 14px; border-radius: 20px; background: rgba(60, 52, 44, 0.86)">
<div aria-hidden="true" style="width: 38px; height: 38px; flex: none; border-radius: 9px; background: #120e09; border: 2px solid #f7931a; box-sizing: border-box; display: flex; align-items: center; justify-content: center; font-family: 'Jacquard 12', serif; font-size: 26px; color: #f7931a">₿</div>
<div style="display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0">
<div style="display: flex; justify-content: space-between"><span style="font-size: 14px; font-weight: 700">[アプリ名]</span><span style="font-size: 12px; color: #d8cdb8">いま</span></div>
<span style="font-size: 14px">lnとむさんから2,100 satsのZap</span>
<span style="font-size: 13px; color: #d8cdb8">「勉強会の資料ありがとう！」</span>
</div>
</div>

<div style="display: flex; gap: 12px; padding: 14px; border-radius: 20px; background: rgba(60, 52, 44, 0.86)">
<div aria-hidden="true" style="width: 38px; height: 38px; flex: none; border-radius: 9px; background: #120e09; border: 2px solid #f7931a; box-sizing: border-box; display: flex; align-items: center; justify-content: center; font-family: 'Jacquard 12', serif; font-size: 26px; color: #f7931a">₿</div>
<div style="display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0">
<div style="display: flex; justify-content: space-between"><span style="font-size: 14px; font-weight: 700">[アプリ名]</span><span style="font-size: 12px; color: #d8cdb8">3分前</span></div>
<span style="font-size: 14px">新しいDMが届きました</span>
<span style="font-size: 13px; color: #d8cdb8">本文はアプリを開くと表示されます</span>
</div>
</div>

<div style="display: flex; gap: 12px; padding: 14px; border-radius: 20px; background: rgba(60, 52, 44, 0.86)">
<div aria-hidden="true" style="width: 38px; height: 38px; flex: none; border-radius: 9px; background: #120e09; border: 2px solid #f7931a; box-sizing: border-box; display: flex; align-items: center; justify-content: center; font-family: 'Jacquard 12', serif; font-size: 26px; color: #f7931a">₿</div>
<div style="display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0">
<div style="display: flex; justify-content: space-between"><span style="font-size: 14px; font-weight: 700">[アプリ名]</span><span style="font-size: 12px; color: #d8cdb8">18分前</span></div>
<span style="font-size: 14px">hodler_mikaさんほか2人がいいねしました</span>
<span style="font-size: 13px; color: #d8cdb8">「今夜は四谷でハードウェアウォレットの勉強会…」</span>
</div>
</div>

<div style="display: flex; gap: 12px; padding: 14px; border-radius: 20px; background: rgba(60, 52, 44, 0.86)">
<div aria-hidden="true" style="width: 38px; height: 38px; flex: none; border-radius: 9px; background: #120e09; border: 2px solid #f7931a; box-sizing: border-box; display: flex; align-items: center; justify-content: center; font-family: 'Jacquard 12', serif; font-size: 26px; color: #f7931a">₿</div>
<div style="display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0">
<div style="display: flex; justify-content: space-between"><span style="font-size: 14px; font-weight: 700">[アプリ名]</span><span style="font-size: 12px; color: #d8cdb8">1時間前</span></div>
<span style="font-size: 14px">ノード太郎さんが返信しました</span>
<span style="font-size: 13px; color: #d8cdb8">参加します！初心者でも大丈夫ですか？</span>
</div>
</div>

</section>
</div>
</body>
</html>
```
