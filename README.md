<p align="center">
  <img src="assets/icon/icon-512.png" width="128" height="128" alt="Noroshi のアイコン">
</p>

# Noroshi（のろし）

自分専用の Nostr クライアント。iPhone・Android・Web・Mac で動きます。見た目は Misskey のような一般的な SNS の形を土台に、押せるのろしスタンプや Kemuri（ストーリー）、広場などの個性を足しています。

名前は「狼煙（のろし）」から。丘から丘へ合図を中継していく狼煙を、中央サーバーを持たずにリレーが投稿を運ぶ Nostr になぞらえています。
企画・仕様・作業ルールは [`CLAUDE.md`](./CLAUDE.md) にまとめてあります。

## できること

- **見る**：フォロー・日本語・English・グローバル・ほかの言葉（中文・한국어・Español など）・人気・はじめまして・好きなハッシュタグのタブ・ハイライト・リスト・動画・記事・DVM のおすすめのフィード（横にはらって切り替え）、スレッド、画像・動画、ライブ配信（アプリの中で見てチャット）、Kemuri（ストーリー）、広場（ホームの「広場」のタブ。フォロー・日本語の人がアバターになって歩き、投稿を吹き出しで話す。下の「いまの声」で新着を追い、届いた反応を演出で見る）、Web（nsite）、公開のチャンネル（NIP-28）
- **書く**：投稿・返信・引用・連投、写真と動画（Blossom）・写真として出す（NIP-68）・落書き（描くところの再生つき。落書きで返信・手描きスタンプ・手書き DM も。[docs/doodle.md](./docs/doodle.md)）、予約送信・送信の取り消し・下書き（ほかの端末とそろえる NIP-37）、投稿の編集（kind 1010）、投票、ライブ配信のお知らせ、イベントの予定（NIP-52）、長い記事（NIP-23）とハイライト（NIP-84）
- **反応**：絵文字・のろしスタンプ・文字スタンプ（いくつも付けられる）・絵文字パック（NIP-30）、リポスト、Zap（NWC・ウォレットなしでも請求書で・名前を出さずに・何人かで分ける）
- **DM**：NIP-17（グループ・返信・リアクション・暗号化した写真と動画）、ピン留め・スター・はらって既読
- **グループチャット（Marmot）**：MLS で端から端まで暗号化したグループチャット（White Noise など、Marmot に対応したアプリの人と話せる。作る・招待・参加・メンバーの管理・暗号化した写真と動画・リアクション・送信の取り消し・グループのアイコン・消えるメッセージ・解散・知らない人の招待をたたむ・通知サーバーで新着を知らせる）
- **通知**：いいね・返信・Zap・DM、キーワード・投稿の通知、期間つきミュート、おやすみ時間、アプリを閉じているあいだの通知（`server/`）
- **プロフィール**：4 つの形（名刺・ひろびろ・ポスター・すっきり）、本人の確かめ（NIP-39）、バッジ、足あと、名刺の交換（QR）、のろしの記録（曜日・時間帯ごとの投稿）
- **安全**：知らない人の返信・通知をたたむ、DM のリクエスト、スパムらしい投稿をたたむ、フォローしている人の通報、ミュート一覧を借りる・ほかの端末とそろえる（NIP-51 の非公開も）、籠城モード、人の通報、プライバシーロック（Face ID）、アカウントを消す（NIP-62）、使わないリレー
- **そのほか**：ルビ、ゆるキャラ「のろしくん」、アプリの口調（関西弁・武士・ギャル）
- **ログイン**：リモート署名（NIP-46）・アプリ内保存（Face ID・Touch ID）・ブラウザ拡張・読み取り専用、アカウントの作成（12 語の言葉 NIP-06 でも控えられる）と切り替え
- **リスト**：人のリスト（kind 30000）・非公開のブックマーク・バッジ（kind 10008）・Blossom サーバーと検索のリレーの一覧を、ほかのクライアントとそろえる
- **言葉**：日本語と英語の画面（端末に合わせる・設定とログイン画面で切り替え）、自分と違う言葉の投稿の下の「翻訳する」と自動で訳す（端末の中で訳せるとき）、リレーのおすすめの組（日本向け・世界向けなど）
- **見た目**：投稿の並べ方（区切り線のリスト・もちもちのカード）と投稿のボタン、明るさ・メインの色を選べる（ネオブルータルの着せ替えは 2026-11-20 に消した）
- **どこでも**：iPhone・Android・Web（Vercel）・Mac アプリ（Electron）が同じコード

いつ・なぜ足したか、直したかは [HISTORY.md](./HISTORY.md) にあります。

## アイコン

原本は `assets/icon/noroshi-art.svg`（水色の地に、ずらした影のピンクの「の」と、のぼるけむりの泡。2026-11-16 から）。形だけの `assets/icon/noroshi-mark.svg` は、Android のテーマアイコンと通知のアイコンに使います。絵を変えたら、次の 2 つを順に流します。

```bash
node scripts/make-icon-art.mjs
```

```bash
python3 scripts/make-app-icons.py
```

1 つ目（Playwright の Chromium）が SVG を 1024 四方の PNG（`noroshi-art.png`・`noroshi-mark.png`）にし、2 つ目（Pillow）がそこからほかの PNG と ICO を書き出します。

| ファイル | 用途 |
|---|---|
| `assets/icon/noroshi-art.svg` | 原本（`noroshi-art.png` はその PNG） |
| `assets/icon/noroshi-mark.svg` | 形だけ（`noroshi-mark.png` はその PNG） |
| `assets/icon.png` | iPhone のアイコン（1024px・透明なし。角は OS が丸める） |
| `assets/splash-icon.png` | 起動画面（地は絵と同じ水色 `#4dd6ff`。`app.json` の expo-splash-screen） |
| `favicon.ico`、`favicon-16/32/48.png` | ファビコン（Web 版は `assets/favicon.png` に 48px を使う） |
| `apple-touch-icon.png`、`icon-192/512.png` | Web・PWA 用 |
| `icon-maskable-192/512.png` | PWA の maskable アイコン用。絵を 72% に縮めて、真ん中の円に収めている |
| `assets/android/` | Android 用。形が変わるアイコンの地（絵と同じ水色）と絵（丸く切っても泡が切れないよう 58% に縮める）、テーマアイコン・通知のアイコン（`noroshi-mark` の形） |
| `desktop/icons/icon.png` | Mac アプリ用（1024 四方の中に、角を丸めた 824 四方の絵とうすい影） |

## 1. はじめての準備（Mac）

1. **Xcode** を App Store から入れて、一度起動しておく（追加コンポーネントのインストールを済ませる）
2. **Node.js**（22 以上）を入れる
3. このリポジトリを取ってきて、パッケージを入れる

   ```sh
   git clone https://github.com/Itokichi0000/nostr-client.git
   cd nostr-client
   npm install
   cp .env.example .env
   ```

> `.npmrc` で `legacy-peer-deps=true` にしています。NDK Mobile が古い Expo のバージョンを前提にした
> 宣言をしているためで、実際には今の Expo（SDK 57）で動かしています（7章）。

## 2. 開発ビルドの起動方法

NDK Mobile は SQLite などのネイティブ機能を使うため、**Expo Go では動きません**。
「開発ビルド」（このアプリ専用の Expo Go のようなもの）を作って使います。

### シミュレーターで動かす

```sh
npx expo run:ios
```

初回は数分かかります。2 回目からは `npx expo start` だけで、コードの変更がすぐ反映されます。
Face ID はシミュレーターのメニュー「Features → Face ID → Enrolled」で使えるようになります。

### 実機（iPhone）で動かす

iPhone を USB でつないで `npx expo run:ios --device`、または EAS で開発ビルドを作ってインストールします（3章の `development` プロファイル）。
プッシュ通知と Face ID の確認は実機で行ってください。

### 無料の Apple ID で iPhone に入れて普段使いする

Apple Developer Program（有料）に入らなくても、Mac から自分の iPhone に入れられます。
通知は ntfy で受け取ります（4章）。**7 日ごとに入れ直しが必要**なこと、無料で入れられるアプリが 3 つまでなことだけが制限です。

**最初の 1 回だけ**

1. Mac の App Store で **Xcode** を入れて一度開き、追加のコンポーネント（iOS）を入れる
2. Xcode →「Settings」→「Accounts」→ 左下の「＋」→「Apple ID」で自分の Apple ID を追加する（「(Personal Team)」と出れば OK）
3. iPhone を USB で Mac につなぎ、iPhone に出る「このコンピュータを信頼しますか？」で「信頼」
4. iPhone の「設定 → プライバシーとセキュリティ → デベロッパモード」をオンにして再起動する
   （項目が見当たらないときは、先に下の 5 を一度実行すると出てきます）

**入れる（入れ直す）**

5. iPhone を Mac につないでロックを外し、ターミナルでこのフォルダーに入って実行する
   ```sh
   bash scripts/iphone.sh
   ```
   - main の最新を取ってきて、部品を入れ、iOS のプロジェクトを作り直し（`expo prebuild --clean`）、つないでいる iPhone に Release で入れるところまで、1 回で行います。初回は 10 分ほどかかります
   - 先に Mac の準備（Xcode・Node.js・CocoaPods・署名の証明書）と、つないでいる iPhone を確かめ、足りないものがあれば何をすればよいかを日本語で出して止まります。iPhone が何台もつながっていれば、番号で選びます
   - Release で入れるので、アプリの中にプログラムがまるごと入り、**Mac がなくても外で使えます**
   - ほかのブランチで入れるとき：`bash scripts/iphone.sh <ブランチ名>`。手元のコードのまま入れるとき：`bash scripts/iphone.sh --here`
   - `.env` に通知サーバーの URL（`EXPO_PUBLIC_NOTIFY_SERVER_URL`）があって、無料の Apple ID で入れるとき：`bash scripts/iphone.sh --no-push`（プッシュ通知の権限を外して作ります。通知は ntfy で受け取る）
   - 入れ終わると、設定 → アプリの情報 の「build」に、作ったコードの番号（例：`db622a4`）が出ます。スクリプトは「入れました」と出て自分で終わります（Ctrl+C は要りません）
   - Mac の中のシミュレーター（「iPhone 18 Pro」など）は一覧に出しません。iPhone がロック中で見えないときは「iPhone が見つかりません」で止まります
   - スクリプトを使わずに入れるときは、`npm install` → `npx expo prebuild --platform ios --clean` → `npx expo run:ios --device --configuration Release --no-bundler` の順に実行します
6. 初めて開くときに「信頼されていないデベロッパ」と出たら、iPhone の「設定 → 一般 → VPN とデバイス管理」→ 自分の Apple ID →「信頼」

**うまくいかないとき**

| 出たメッセージ | すること |
| --- | --- |
| Signing requires a development team / No profiles for … / No code signing certificates | Xcode の「Settings → Accounts」で Apple ID を選び、「Manage Certificates…」→ 左下の「＋」→「Apple Development」を作って、もう一度 5 を実行（署名は `expo run:ios` が証明書から自動で設定します） |
| …is not available / Failed to register bundle identifier | Bundle ID がほかの人と重なっています。`.env` に `IOS_BUNDLE_ID=com.自分の名前.noroshi.dev` のように書いて、もう一度 5 を実行 |
| Personal development teams do not support the Push Notifications capability | `bash scripts/iphone.sh --no-push` で入れ直す（`.env` の `EXPO_PUBLIC_NOTIFY_SERVER_URL` を空にしても同じ。通知は ntfy で受け取る） |
| 7 日たってアプリが開かなくなった | もう一度 5 を実行（上書きで入るので、ログインや設定はそのまま） |
| Timed out waiting for all destinations（Browsing on the local area network…） | iPhone が見つかっていません。ケーブルでつないでロックを外したままにし、デベロッパモードがオンか確かめる。直らなければ Xcode の「Window → Devices and Simulators」で iPhone を選び、準備が終わるまで待ってから、もう一度 5 を実行 |
| Cannot launch Noroshi on … because the device is locked | 入ってはいます。ホーム画面から開く。作っている 10 分ほどのあいだに iPhone が自動でロックしたため。次からは待つあいだだけ「設定 → 画面表示と明るさ → 自動ロック」を「なし」に |
| …has not been explicitly trusted by the user / invalid code signature | 入ってはいます。iPhone の「設定 → 一般 → VPN とデバイス管理」→ 自分の Apple ID →「信頼」を押して、ホーム画面から開く |
| iPhone が見つかりません | ケーブルでつないでロックを外す・「このコンピュータを信頼」・デベロッパモードをオン（Xcode の「Window → Devices and Simulators」で一度選ぶと、デベロッパモードの項目が出てきます） |
| CDN: trunk URL couldn't be downloaded … Timeout was reached（ネイティブの部品を取ってこられませんでした） | CocoaPods のサーバーにつながっていません。スクリプトは 3 回まで試してから止まります。少し時間をおくか回線を替えて、もう一度 5 を実行。何度やっても同じなら `pod repo remove trunk` → `pod setup` のあとで |
| The maximum number of apps for free development profiles has been reached | 無料の Apple ID で入れられるのは 3 つまで。Xcode で入れたほかのアプリを iPhone から消す |

- アプリを消してから入れ直すと、ログインや DM の記録も消えます。入れ直しは上書きで
- 2 回目からはケーブルなしでも入れられます：Xcode の「Window → Devices and Simulators」で iPhone を選び「Connect via network」にチェック（同じ Wi-Fi のとき）

### 開発用のテストリレー

公開リレーに投稿しすぎないよう、ローカルのテストリレーを用意しています。

```sh
npm run dev-relay -- --seed
```

`--seed` を付けると、付録A の見本と同じサンプルの投稿・反応・Zap・DM が入ります。表示される npub でログインしてください（読み取り専用）。

- アプリの「マイページ → 設定 → リレー（このアプリ）」で **開発リレー** を選び、アプリを再起動すると、このリレーにだけ接続します
- 実機から使うときは、`.env` の `EXPO_PUBLIC_DEV_RELAY_URL` を Mac の IP アドレス（例 `ws://192.168.1.10:7777`）にします
- リレーはメモリ上だけで動くので、止めるとデータは消えます
- 開発モードでは公開リレーにつながらないので、リモート署名と NWC は使えません（どちらも外部のリレーを通るため）

### Web 版をパソコンで動かす

```sh
npx expo start --web
```

ブラウザで開発者ツールのデバイス表示を **390×844** にすると、iPhone と同じ大きさで見られます。
公開するときと同じものを作って確かめるときは `npm run build:web`（`dist/` にできる）。Web 版でできること・できないことは [3-2 章](#3-2-web-サイトとして公開するvercel) に。

### チェック

```sh
npm run typecheck
npm run lint
npm run check:native
npm run check:marmot
npm run test:unit
npm run test:doodle
npm run e2e
```

`npm run test:unit` は**ユニットテスト**です。画面を持たない計算の部品（遊び機能のフラグ・演出の粒・ブロック高と半減期・端末内の統計・独自の kind とタグ）を、Node でそのまま動かして確かめます（1 秒ほど。テストは `tests/unit/`）。

`npm run test:doodle` は、落書き（[docs/doodle.md](./docs/doodle.md)）のユニットテストです（Node 22.6 以上、1 秒ほど）。線のエンコード／デコード・間引き・再生の時間割と、落書きの投稿・返信・描き順のイベント・スタンプのリアクション・手書き DM のタグの組み立てを確かめます。

`npm run check:marmot` は、Marmot（MLS のグループチャット）のつなぎを Node の上で確かめます（Node 22.6 以上、20 秒ほど）。iPhone・Android 用の暗号の部品が、ブラウザの WebCrypto 版と同じ結果になること、iPhone のまね（WebCrypto・structuredClone がなく、URL と AbortController が React Native の作り）でも、グループを作る → 招待 → 送受信 → 人を足す・外す → 開き直す → 抜ける、写真を暗号化して送って復号 → リアクション → 取り消し → 消える時間 → アイコン → 解散、が通ることを見ます。

`npm run e2e` は**自動の確認**です。Web 版をテスト用のリレーにだけつなぐ設定で作り、ブラウザを自動で動かして、ログイン・投稿と削除・返信の数・フォローしたあとの一覧・Zap の花火・ミュート・のろしの広がり・共有・パソコン幅の操作を確かめます（2 分ほど）。公開リレーにはつなぎません。

- はじめてのときだけ、確認に使うブラウザを入れます：`npx playwright install chromium`
- 作り直さずに確かめるとき：`npm run e2e -- --no-build`。1 つだけ：`npm run e2e -- --no-build --only=ミュート`
- 通らなかったときは、最後の画面が `.e2e-out/` に残ります
- Playwright が入れたものとは別の Chromium で確かめるとき：`CHROMIUM_PATH=/path/to/chromium npm run e2e`（`npm run soak`・`soak:outbox` も同じ）

## 3. TestFlight で配る（EAS Build）

TestFlight は、App Store に出す前のアプリを iPhone に入れるための Apple のしくみです。2 章の「無料の Apple ID で入れる」とちがって、**7 日ごとの入れ直しが要らず**、Mac につながなくても更新でき、仲間にも配れます（1 つのビルドは 90 日使えます）。
ビルドは Expo のサーバー（EAS Build）で行うので、Mac で Xcode を動かす必要はありません。

| | 無料の Apple ID（2 章、`scripts/iphone.sh`） | TestFlight（この章） |
| --- | --- | --- |
| 費用 | なし | Apple Developer Program（年額・有料） |
| アプリの ID（Bundle ID） | 前から使っている ID（初期は `com.example.satsosnostr`、`.env` の `IOS_BUNDLE_ID`） | `com.itokichi.noroshi`（`app.json`） |
| 入れ直し | 7 日ごと（Mac につなぐ） | 要らない（ビルドは 90 日） |
| 配れる相手 | 自分だけ | 自分（内部テスター）と仲間（外部テスター） |

2 つは**別のアプリ**として並びます。TestFlight 版では、ログインをし直してください（秘密鍵を控えてから、無料の版は消してかまいません）。

> 無料の Apple ID で `com.itokichi.noroshi` を使わないでください。個人チームで一度でも使うと、Apple Developer Program のチームで「使えない」と言われることがあります。`scripts/iphone.sh` は、`.env` に `IOS_BUNDLE_ID` がなければ前からの `com.example.satsosnostr` で入れます。

### いちばん簡単：全部まとめて行うスクリプト（Mac で）

準備ができているかわからないときは、これを実行します。足りない準備は、ページを開きながら 1 つずつ案内します。

```bash
git checkout main && git pull origin main && bash scripts/testflight.sh
```

1. main の最新を取ってくる（古いコードでビルドすると「Configure expo-updates」で止まる）
2. 部品を入れる（`npm ci`）
3. Expo にログインしているか（していなければログインの画面）
4. 点検（`npm run testflight:check`）
5. Apple Developer Program に入っているか（最初の 1 回だけ聞く）
6. ビルドして TestFlight に送る（初回は Apple のログインなどを聞かれるので、Enter で進める）
7. 自分の iPhone に入れる準備（内部テストのグループ・自動配信）と、main に入ったら自動で届ける準備（GitHub とのつなぎ）を、ページを開いて案内する（最初の 1 回だけ）

済んだ準備は `~/.noroshi/testflight` に覚えて、次から聞きません。

| 付けるもの | すること |
| --- | --- |
| （なし） | 上の全部 |
| `--check` | 確かめるだけ（ビルドしない） |
| `--update` | ビルドし直さずに、JavaScript の直しだけを届ける（`npm run update`） |
| `--setup` | 一度済ませた準備も、もう一度案内する |
| `--here` | 取ってこないで、手元のコードのまま |

ビルドは `.env` を読まずに行います（EAS のサーバーには `.env` がないので、読むと手元とサーバーで中身の型が食い違う）。止まったときは、わけと、記録のページの URL を出します。

### 準備（最初の 1 回だけ）

1. **Apple Developer Program に登録する**（https://developer.apple.com/programs/enroll/ ）
   - 個人（Individual）で登録します。Apple ID の 2 ファクタ認証が要ります
   - 支払いのあと、使えるようになるまで 1〜2 日かかることがあります。App Store Connect（https://appstoreconnect.apple.com ）に入れれば準備完了です
2. **Expo にログインする**（このプロジェクトはもう EAS につながっています。`app.json` の `owner: itokichi` のアカウントで）

   ```sh
   npx eas-cli@latest login
   ```

3. **点検する**

   ```sh
   npm run testflight:check
   ```

   Bundle ID・アイコン・説明文（Face ID・写真・カメラ・マイク）・プライバシーマニフェスト・本番のリレーの設定などを確かめます。「×」が出たら、その下の「→」のとおりに直します。「！」は知らせるだけです

### ビルドして TestFlight に送る

```sh
npm run testflight
```

点検 → EAS Build（本番用、`eas.json` の `production`）→ App Store Connect への送信（`--auto-submit`）までを 1 回で行います。

- **初回だけ**いくつか聞かれます。基本はすべて Enter（はい）で進めます
  - Apple ID でのログイン・チームの選択
  - 配布用の証明書（Distribution Certificate）とプロビジョニングプロファイルを作るか → はい（EAS が作って預かります）
  - App Store Connect にアプリがないときは、作るか → はい。名前（Noroshi）がもう使われていると言われたら、`Noroshi - Nostr` のように変えます（ホーム画面の名前は Noroshi のまま）
  - App Store Connect の API キーを作るか → はい（次から送信でログインを聞かれなくなります）
- ビルドは Expo のサーバーで 15〜30 分ほど（無料のプランは順番待ちがあり、月に作れる数に上限があります）。進み具合は表示される URL で見られます
- 送り終わると、App Store Connect の処理に 5〜15 分ほどかかり、終わるとメールが届きます
- 暗号化の質問：`app.json` で「標準の暗号だけを使う」（`ITSAppUsesNonExemptEncryption = NO`）と申告しているので、ふつうは聞かれません（DM の暗号化は NIP-44・AES など標準のものだけ）

### 自分の iPhone に入れる（内部テスター）

1. App Store Connect →「アプリ」→ Noroshi →「TestFlight」→ 左の「内部テスト」の ＋ でグループを作り、自分（Apple ID）を足す
2. iPhone に App Store から **TestFlight** アプリを入れる
3. 届いた招待のメール、または TestFlight アプリから Noroshi を「インストール」

内部テスターは Apple の審査なしで、送ったビルドをすぐに入れられます。新しい版を送ると、TestFlight アプリに「アップデート」が出ます。

### 仲間に配る（外部テスター）

外部テスターに配るには、Apple の**ベータ版 App 審査**を通します（初回は 1 日ほど。同じ版の 2 つ目のビルドからは短いか、なしのことが多い）。1 つのアプリで 10,000 人まで配れます。
ここからの作業は、ほとんど App Store Connect（ブラウザ）の画面です。Mac でビルドし直す必要はありません（もう TestFlight に届いているビルドをそのまま審査に出します）。

**0. 先に守りを固める**：下の「外の人に配る前に、本人がすること」の 1〜3（main を守る・Expo の 2 段階認証・EAS Update の署名）。外の人に配ったあとは、main に入ったコードと EAS Update が、全員のアプリで動きます。

**1. 連絡先を書く**：`src/legal/legal.json` の `contact` に、利用者からの連絡を受ける先（メールアドレスなど）を書いて、ページを作り直す。**だれでも見られるページに出る**ので、Noroshi 用のアドレスを作るのがおすすめです

```sh
node scripts/make-legal-pages.mjs
```

**2. プライバシーポリシーを公開する**：コミットして main に入れると、Vercel（3-2 章）が `https://<Vercel の URL>/privacy.html` と `/terms.html` を出し、アプリにも EAS Update で届きます。ブラウザで開いて、いちばん下に「連絡先：…」が出ているかを見ます

**3. テスト情報を入れる**：App Store Connect →「アプリ」→ Noroshi →「TestFlight」→ 左のいちばん下の「テスト情報」

| 欄 | 入れるもの |
| --- | --- |
| ベータ版 App の説明 | 下の「審査に出すときに貼る文」の 1（テスターに見える） |
| フィードバックメール | テスターからの連絡を受けるメール（招待メールの返信先にもなり、テスターに見える） |
| プライバシーポリシー URL（欄があれば） | 2 の `privacy.html` |
| ベータ版 App 審査情報 → 連絡先情報 | 名前・電話番号・メール（Apple の審査の人だけが見る） |
| ベータ版 App 審査情報 → サインインが必要です | **オフ**（アカウントはアプリの中で作れる） |
| ベータ版 App 審査情報 → メモ | 下の「貼る文」の 3（英語。`<…>` のところを書き換える） |

**4. 外部のグループを作って、審査に出す**

1. 左の「外部テスト」の ＋ → グループの名前（例：なかま）→「作成」
2. グループの「ビルド」の ＋ → いちばん新しいビルドを選ぶ →「追加」
3. 「テストする内容」に、下の「貼る文」の 2 を入れる →「審査へ提出」
4. 輸出コンプライアンスを聞かれたら「いいえ（標準の暗号化だけ）」

状況は「TestFlight」のビルドの一覧に出ます（審査待ち → 審査中 → テスト中）。結果はメールでも届きます。

**5. 通ったら、招待する**

- 広く配る：グループの「テスター」→「パブリックリンクを作成」→「誰でも参加可能」。**テスターの上限を小さく始める**（50〜100 人ほど。あとで増やせる）。できたリンクを送ると、相手は iPhone に TestFlight アプリを入れてリンクを開くだけで入れられます
- 知っている人だけ：「テスター」の ＋ →「メール」で、相手の Apple ID のメールアドレスを足す

リンクはだれでも人に渡せます。止めたいときは「パブリックリンク」の「管理」から無効にできます。

**6. 次のビルドから**

- JavaScript だけの直しは今までどおりです（EAS Update。審査なしで、外部テスターにも届きます）
- **新しいビルドは、外部のグループには自動で入りません**（自動配信は内部テストだけ）。グループの「ビルド」の ＋ で足して出します。同じ版（`app.json` の `version`、いまは 0.1.0）のあいだは、審査が短いか、ありません。`version` を上げると、また最初の審査になります
- 90 日の期限は外部テスターも同じです。60 日ほどで `npm run testflight:rebuild` → 外部のグループに足す
- App Store に出すときに要る「App のプライバシー」「年齢制限」は、TestFlight だけなら求められません。聞かれたら：プライバシーは下の「外の人に配る前に」の 8、年齢制限は、人が書いたものを制限なく見られるので高めの年齢になります
- Expo の無料のプランは、EAS Update を受け取る人の数（月ごと）に上限があります。人数を増やす前に、expo.dev の Billing で使った量を見ます

#### 審査に出すときに貼る文

**1. ベータ版 App の説明**（日本語。英語の欄があれば、その下の文）

```text
Noroshi（のろし）は、分散型の SNS「Nostr」を読み書きするためのアプリです。
タイムライン、投稿・返信・リアクション（スタンプ）、暗号化した DM、通知、Zap（Lightning の投げ銭）が使えます。
アカウントはアプリの中ですぐに作れます（メールアドレス・電話番号は要りません）。Nostr のアカウントをお持ちの方は、秘密鍵やリモート署名でログインできます。
テスト版のため、不具合や予告のない変更があります。気づいたことは、TestFlight の「フィードバックを送信」から教えてください。
```

```text
Noroshi is a client for Nostr, an open and decentralized social network.
You can read your timeline, post, reply, react with stickers, send encrypted direct messages, get notifications, and send Zaps (optional Lightning tips).
You can create an account inside the app in a few seconds (no email or phone number needed), or log in with an existing Nostr key or a remote signer.
This is a beta: expect bugs and changes. Please send feedback from the TestFlight app. The interface is in Japanese.
```

**2. テストする内容**

```text
はじめての外部テスト版です。次のあたりを触って、気づいたことを教えてください。
・アカウントを作る／ログインする
・タイムラインを読む、投稿・返信・リアクションをする
・DM を送る・受け取る
・重い、固まる、落ちるところがあれば、そのとき何をしていたか
```

**3. 審査情報のメモ**（英語。審査の人が迷わず入れて、ガイドライン 1.2 の機能を見つけられるように）

```text
Noroshi is a client app for Nostr, an open, decentralized social protocol. The interface is in Japanese. No demo account is needed: an account is created on the device in a few seconds.

HOW TO GET IN
1. First launch shows a short tutorial. Tap "スキップ" (Skip) at the top.
2. On the card "はじめる前に" (Before you start), tap "同意して始める" (Agree and start). Every user must accept the Terms of Use before using the app. The Terms state that there is no tolerance for objectionable content or abusive users. Links to the Terms and the Privacy Policy are on this card.
3. Tap "はじめての方：アカウントを作る" (Create an account) -> "鍵を作る" (Generate key) -> tick "nsec を安全な場所に控えました" (I saved my key) -> "このアカウントで始める" (Start with this account).
4. On the Home tab, tap the "日本語" tab at the top to see public posts.

USER-GENERATED CONTENT (Guideline 1.2)
- Terms (EULA): accepted before first use (step 2). Also in メニュー (Menu tab) -> 設定 (Settings) -> アプリの情報 -> 利用規約.
- Report: tap "⋯" on any post -> "通報…" (Report) and choose a reason. The reported post is hidden immediately. On a profile: "⋯" -> "通報…".
- Block: tap "⋯" on a post -> "(name) をミュート" (Mute = block), or "⋯" on a profile -> "ミュート". That user's posts and notifications are hidden immediately.
- Filtering: posts marked as sensitive stay hidden behind a warning until tapped. Keyword filters: 設定 -> ミュート. Replies from strangers and accounts reported by people the user follows are collapsed or hidden by default: 設定 -> 安全（スパム対策）.
- Developer contact: shown at the bottom of the Terms and the Privacy Policy, in the app and at <https://…/privacy.html>. Reports sent there are reviewed within 24 hours.

ACCOUNT DELETION (Guideline 5.1.1)
メニュー -> 設定 -> アカウント -> "アカウントを消す…" (Delete account). This clears the public profile, sends a deletion request to the relays, and removes all data from the device.

PAYMENTS
The app has no purchases, subscriptions, ads or paid content. A "Zap" is an optional person-to-person tip in Bitcoin (Lightning) that a user can send to another user. It is paid from the user's own external Lightning wallet (connected in 設定 -> ウォレット, or by opening the invoice in the user's wallet app). 100% goes to the recipient. The developer never holds or receives funds, and a Zap does not unlock any content or feature.

DATA
The developer collects no data, and the app does not send data to any server run by the developer. Posts are sent to public Nostr relays chosen by the user. Private keys stay on the device in the iOS Keychain, protected by Face ID. The app checks for updates of its JavaScript through Expo (EAS Update); updates do not change the purpose of the app.
```

審査では、人が書いたものを見せるアプリの決まり（ガイドライン 1.2）を見られます。Noroshi では次のように対応しています。

| 求められること | Noroshi では |
| --- | --- |
| 不快な内容を許さない規約に、使う前に同意してもらう | 初めて開くと、ログインの前に「はじめる前に」で同意を求める（`src/lib/terms.ts`、文は `src/legal/legal.json`） |
| 不快な内容を通報できる | 投稿の「⋯」→「通報…」（NIP-56）。通報した投稿は、その場でこの端末から隠れる |
| 悪質な人をブロックできる | 投稿・プロフィールの「⋯」→「ミュート」。言葉のミュート、閲覧注意の投稿を隠す |
| 開発者の連絡先 | 利用規約・プライバシーポリシーの連絡先（`contact`） |

### 新しい版を送る

コードを直したらコミットして、もう一度 `npm run testflight` を実行します。

- ビルド番号は EAS が 1 つずつ増やします（`eas.json` の `autoIncrement`）。見た目の版（1.0 など）を上げたいときは `app.json` の `version`
- 設定 → アプリの情報 の「build」に、作ったコミット（例：`1f24ffb · EAS production`）が出ます
- `.env` は EAS に送られません（`.easignore`）。本番で使う値は `eas.json` の `production.env` に書くか、`npx eas-cli@latest env:create` で登録します。今は「公開リレーにつなぐ」「通知サーバーなし（ntfy で受け取る）」にしています
- TestFlight のビルドは 90 日で使えなくなります。それまでに新しい版を送ります
- 開発ビルドを実機に入れたいときは `npx eas-cli@latest build --platform ios --profile development`

### ビルドし直さずに直しを届ける（`npm run update`）

JavaScript だけの直し（画面・文言・動き・Nostr の処理など、ほとんどの直し）は、ビルドもベータ審査も通さずに届けられます（EAS Update）。

```bash
npm run update
```

- コミットしてから実行します。説明は最後のコミットの 1 行目（`npm run update -- "DM の直し"` で自分で書ける）
- 本番の設定（`eas.json` の `production.env`）で束ねます。`.env`（開発用のリレーなど）は読みません
- 受け取る側：Noroshi を開くと裏で取りに行き、取り終えると「新しい版を読み込みました」が出ます。「いま切り替える」を押すか、次に開いたときに切り替わります。30 分以上裏にあったあと戻ったときにも確かめます。設定 → アプリの情報 の「新しい版を確かめる」でもすぐ確かめられます
- 入ったかは 設定 → アプリの情報 の「build」（`<コミット> · 更新`）と「update」（更新の日時）で見分けられます
- **ネイティブの部品・プラグイン・`app.json` の設定（アイコン・権限など）・ライブラリを変えたときは届きません**。そのときは `npm run testflight` でビルドし直します。`npm run update` は送る前に、いまのコードの型（fingerprint）と同じ型のビルドが EAS にあるかを確かめ、なければ止めて知らせます
- まちがえたときは、前のコミットに戻してもう一度 `npm run update`、または `npx eas-cli@latest update:rollback`
- Android（EAS Build の APK、`--profile android-apk`）にも届けるときは `npm run update -- --android`。`scripts/iphone.sh`・`scripts/android.sh` で入れたものには届きません（Mac で作ったビルドには channel がないため）
- Web 版（Vercel）・Mac アプリ（`desktop/update.sh`）は今までどおり

### main に入ったら自動で届ける（EAS Workflows）

準備が済めば、**GitHub の main に入る（プルリクエストをマージする）だけで、iPhone の TestFlight に届きます**。Mac で Xcode を開いたり、iPhone をつないだりする必要はありません。動くのは Expo のサーバーです（`.eas/workflows/testflight.yml`）。

```
main に入る → 点検（型・Lint・iPhone だけの動き）
            → 中身の型（fingerprint）を計る
            → 同じ型の TestFlight のビルドがある？
                 ある：ビルドし直さずに届ける（EAS Update、数分）… ほとんどの直しはこちら
                 ない：ビルドして TestFlight に送る（30〜60 分）… ライブラリ・アイコン・権限などを変えたとき
```

> Xcode Cloud を使わないわけ：Noroshi は `ios/` フォルダを Git に入れず、ビルドのたびに `expo prebuild` で作る形（Expo の CNG）です。Xcode Cloud はリポジトリの中の Xcode のプロジェクトをそのままビルドするので、Node.js を入れて `ios/` を作るスクリプトを別に書くことになります。EAS はもう証明書を預かっていて、`npm run update` と同じ「ビルドが要らなければ更新で届ける」も選べます。

#### 準備（最初の 1 回だけ）

1. **1 回は手でビルドして送る**：まだなら `npm run testflight`（上の「ビルドして TestFlight に送る」）。App Store Connect にアプリができ、証明書が EAS に預けられます
2. **App Store Connect の API キーを EAS に預ける**（自動で送るとき、Apple のログインを聞き返せないため）

   ```bash
   npx eas-cli@latest credentials --platform ios
   ```

   `production` →（Apple ID でログイン）→「App Store Connect: Manage your API Key」→「Set up your project to use an API Key for EAS Submit」を選びます。`npm run testflight` のはじめに API キーを作っていれば、もう入っています

3. **アプリの番号を eas.json に書く**（Noroshi は書き込み済み：6829104064）：App Store Connect →「アプリ」→ Noroshi →「App 情報」の「Apple ID」（10 桁ほどの数字）を、`eas.json` の `submit.production` に書いてコミットします

   ```json
   "submit": {
     "production": {
       "ios": { "ascAppId": "1234567890" }
     }
   }
   ```

4. **GitHub と EAS をつなぐ**：https://expo.dev → itokichi → sats-os-nostr →「Project settings」→「GitHub」で、Expo の GitHub アプリを入れ、`Itokichi0000/nostr-client` を選んでつなぎます（GitHub の Secrets に鍵を置く必要はありません）
5. **届いたらすぐ入るようにする**
   - App Store Connect →「TestFlight」→ 内部テストのグループで「自動配信（Automatic Distribution）」をオンにする（新しいビルドが審査なしで自分に届く）
   - iPhone の TestFlight アプリ → Noroshi →「自動アップデート」をオンにする
6. **試す**：`npm run testflight:check` で「！」が出ていないかを見てから、手で 1 回動かします

   ```bash
   npx eas-cli@latest workflow:run .eas/workflows/testflight.yml
   ```

   進み具合は表示される URL（expo.dev の「Workflows」）で見られます

#### ふだん

- **プルリクエストをマージするだけ**です。JavaScript だけの直しなら数分で、Noroshi を開いたときに「新しい版を読み込みました」が出ます。ネイティブが変わったときは、30〜60 分ほどで TestFlight アプリに「アップデート」が出ます（自動アップデートがオンなら勝手に入ります）
- README・`docs/`・`server/`・`desktop/`・`.github/` だけを変えたときは動きません。ほかの変更でも動かしたくないときは、コミットのメッセージに `[eas skip]` を入れます
- 点検（型・Lint・`check:native`）が通らないと何も届けません。expo.dev の Workflows に、どこで止まったかが出ます
- **90 日の期限**：JavaScript だけの直しが続くと、新しいビルドが作られないまま TestFlight のビルドが 90 日で切れます。60 日ほどたったら、型が同じでもビルドし直します（TestFlight アプリの Noroshi に、残りの日数が出ます）

  ```bash
  npm run testflight:rebuild
  ```

- 手元の `npm run testflight`・`npm run update` も今までどおり使えます（同じビルド・同じ channel を使います）
- 仲間（外部テスター）には、新しいビルドをグループに足して審査に出す手順が今までどおり要ります（EAS Update で届く直しは、審査なしで仲間にも届きます）

### 外の人に配る前に、本人がすること（リポジトリの外の守り）

外部テスター・一般の人に配ると、**main に入ったコード・EAS Update で送った JavaScript が、全員のアプリで動きます**（秘密鍵を Face ID で開いたあとの署名・DM・ウォレットにも触れられます）。リポジトリの中では守れないので、次を本人が設定します（2026-11-03 の点検）。

1. **GitHub の main を守る**：リポジトリの Settings → Rules → Rulesets →「New branch ruleset」。対象は `main`。「Require a pull request before merging」「Require status checks to pass」「Block force pushes」「Restrict deletions」をオンにし、Bypass list は空にする（GitHub Actions・アプリも入れない）。Settings → Collaborators で、書ける人が自分だけかも確かめる
2. **Expo のアカウントを守る**：expo.dev → Account settings で 2 段階認証をオン。プロジェクトのメンバーが自分だけか、使っていないアクセストークン（Access tokens / Robot users）がないかを確かめて消す。GitHub の Expo のアプリ（Settings → Integrations → Applications）は、このリポジトリだけに絞る
3. **EAS Update に署名する（強くすすめる）**：署名した更新だけをアプリが受け付けるようにする。Expo のアカウントが乗っ取られても、偽の JavaScript を全員に送れなくなる。一度ビルドし直す（`npm run testflight`）必要があります

   ```bash
   npx expo-updates codesigning:generate --key-output-directory ~/noroshi-keys --certificate-output-directory certs --certificate-validity-duration-years 10 --certificate-common-name "Noroshi"
   npx expo-updates codesigning:configure --certificate-input-directory certs --key-input-directory ~/noroshi-keys
   ```

   - `certs/`（公開の証明書）はコミットしてよい。`~/noroshi-keys`（秘密の鍵）は**コミットしない・EAS の環境変数にも入れない**（入れると、Expo のアカウントの乗っ取りを防げなくなる）
   - 署名したあとは、更新は自分の Mac から `npx eas-cli@latest update --channel production --private-key-path ~/noroshi-keys/private-key.pem` で送る。`.eas/workflows/testflight.yml` の自動の更新（`update_ios`）は鍵を持たないので、ビルドだけにする（更新の job を消すか、手で動かすときだけにする）
4. **`npm run update` は main だけ**：origin/main と同じコードのときだけ送ります（ためしのブランチを全員に届けないため。どうしても送るときは `--force`）
5. **連絡先**：`src/legal/legal.json` の `contact`（上の「仲間に配る」の 1）。利用規約に「24 時間以内に確かめて対応します」と書いているので、通報を受けたときの対応（開発者のミュート一覧を初期値で借りる、など）も決めておく【要確認】
6. **Android のパッケージ名**：`app.json` の `android.package` は `com.matthew.noroshi`（2026-11-26 に仮の `com.example.satsosnostr` から変えた）。Zapstore はこの名前でアプリを見分けるので、もう変えない（変えると別のアプリになり、更新が届かない）
7. **暗号の輸出の申告**：`app.json` の `ios.config.usesNonExemptEncryption` は `false`。DM の暗号化（NIP-44・AES-GCM）は、ふつうのメッセージアプリと同じ「申告が要らない暗号」に当たる考えで `false` にしています。フランスなど一部の国に配るときは、App Store Connect の「輸出コンプライアンス」の案内を確かめる【要確認】
8. **App のプライバシー**：開発者は集めていませんが、アプリの更新（expo-updates）は起動のたびに Expo に IP アドレスと端末ごとの番号を送ります（プライバシーポリシーの 3 に書いた）。Expo の案内（「App Store のプライバシーの質問」）を見て、「データを収集していない」でよいかを確かめる【要確認】
9. **点検用の写し（`noroshi-review`）**：いまは**公開**になっています。点検の人だけに見せるなら、GitHub の Settings → General → Danger Zone →「Change visibility」で Private にしてから招待する（公開のままだと、見つかった弱いところを issue に書くと誰でも読めます）

### うまくいかないとき

| 出たメッセージ | すること |
| --- | --- |
| You have no team associated / Apple Developer Program に入っていない | 登録の手続きが終わるのを待つ。App Store Connect に入れるようになってから、もう一度 |
| Bundle identifier … is not available | ほかの人（または無料の Apple ID の個人チーム）が使っています。`app.json` の `ios.bundleIdentifier` を変える（App Store Connect にアプリを作る前に決める。作ったあとは変えられない） |
| ITMS-90683: Missing purpose string | 説明文が足りない。`npm run testflight:check` に出る項目を直す（使わない機能の説明文は `app.config.js` の `UNUSED_PURPOSES`） |
| ITMS-91053: Missing API declaration | プライバシーマニフェストが足りない。メールに書かれた項目を `app.json` の `ios.privacyManifests` に足す |
| TestFlight に「輸出コンプライアンス情報がありません」 | 「いいえ（標準の暗号化だけ）」を選ぶ |
| 証明書・プロファイルのエラー | `npx eas-cli@latest credentials` で iOS → production を選び、作り直す |
| 審査で「ガイドライン 1.2」と言われた | 上の表のどれが足りないと言われたかを知らせてほしい |
| 審査で「ガイドライン 3.1.1」（Zap がアプリ内課金に当たる）と言われた | Zap は人から人への任意の投げ銭で、何も買えず、開発者は受け取らない（ガイドライン 3.2.1 (vii) の「個人間の贈り物」）と返信する。それでもだめなら、投稿の下の ⚡ を外してプロフィールの Zap だけにする案がある（ほかの Nostr アプリが通した形）。メールの文を知らせてほしい |
| 審査で「ガイドライン 1.4.3」（たばこ）と言われた | アイコンの水たばこの絵のこと。アイコンを替える（`assets/icon/noroshi-art.png` → `python3 scripts/make-app-icons.py` → ビルドし直し） |
| ビルドが「Configure expo-updates」で止まる（Unknown error） | 手元の `.env` の値で、手元とサーバーの中身の型が違っている。`npm run testflight:check` の「手元とサーバーで中身の型が同じか」を見る（通知サーバーの URL は `eas.json` の `NOROSHI_NO_PUSH=1` で本番から外している） |
| `"build.production.env.…" is not allowed to be empty` | `eas.json` の `production.env` に空の値がある。その行を消す（新しい eas-cli は空の値を断る） |
| Workflows の「TestFlight に送る」で `App Store Connect API Keys cannot be set up in --non-interactive mode` | 上の「準備」の 2（API キー）をする |
| Workflows の「TestFlight に送る」で `ascAppId` が要ると言われる | 上の「準備」の 3（`eas.json` の `ascAppId`） |
| main に入れても Workflows が動かない | 上の「準備」の 4（GitHub とのつなぎ）。expo.dev の Project settings → GitHub に `Itokichi0000/nostr-client` が出ているか |
| 毎回ビルドになり、更新で届かない | 手元とサーバーで型（fingerprint）が食い違っている。Workflows の「中身の型を計る」に出る型と、expo.dev の Builds の runtime version を送ってほしい |

## 3-2. Web サイトとして公開する（Vercel）

同じコードをブラウザで使える Web サイトとして公開できます。置き場所は [Vercel](https://vercel.com)（無料の Hobby プラン。非公開リポジトリのままで使えます）。
設定は `vercel.json` に書いてあるので、Vercel の画面で選ぶのはリポジトリだけです。

### はじめて公開する

1. [vercel.com](https://vercel.com) で **Continue with GitHub** からアカウントを作る（Hobby を選ぶ）
2. ダッシュボードの **Add New… → Project** を開く
3. **Import Git Repository** に `nostr-client` が出なければ、**Adjust GitHub App Permissions** から Vercel にこのリポジトリを見せる（非公開リポジトリなので、この許可が必要）
4. `nostr-client` の **Import** を押す。Framework Preset は **Other** のまま、ビルドの設定・環境変数も触らずに **Deploy**
5. 数分でビルドが終わり、`https://<プロジェクト名>.vercel.app` が発行される

以後は、`main` に push するたびに本番の URL が自動で作り直されます。`main` 以外のブランチに push すると、確認用の URL（Preview）が別に発行されます（Preview は既定で Vercel にログインした本人しか開けません）。
自分のドメインを使うときは、Vercel のプロジェクトの **Settings → Domains** で足します。

### Vercel がやっていること（`vercel.json`）

| 項目 | 内容 |
| --- | --- |
| `npm ci` → `npm run build:web` | `expo export --platform web` で `dist/` に静的なサイトを作り、`assets/icon/` の PNG を `dist/icons/` に写す（ホーム画面のアイコン用） |
| `rewrites` | `/thread/…` などを直接開いたり再読み込みしたりしても画面が出るよう、ファイルがない URL はすべて `index.html` を返す |
| `headers` | ファイル名にハッシュが付いた JS・画像・フォントは 1 年キャッシュする |

`index.html` のひな形は `public/index.html`、ホーム画面に追加したときの設定は `public/manifest.webmanifest` です（`public/` の中身はそのまま公開されます）。

### Web 版でできること・できないこと

| | Web 版 |
| --- | --- |
| ログイン | **ブラウザ拡張（NIP-07、推奨）**：nos2x・Alby などに署名を頼む。再読み込みしてもログインが残る<br>**リモート署名（NIP-46）**：パソコンでは bunker:// を貼るのが確実（nostrconnect:// の「署名アプリで開く」は、署名アプリが入っている端末でだけ開く）。ログインが残る<br>**秘密鍵を入れる**：nsec（または ncryptsec）を入れる。「このブラウザに保存する」ならパスワードで暗号化して残し、開き直したときにパスワードを聞く。保存しなければ再読み込みで読み取り専用に戻る<br>**新しく作る**：その場で鍵を作る（保存のしかたは「秘密鍵を入れる」と同じ）<br>**読み取り専用**：iPhone 版と同じ |
| 投稿・いいね・DM・フォロー・検索・設定 | iPhone 版と同じ |
| Zap（NWC） | 使えるが、接続文字列は保存しない（再読み込みで切れる） |
| 確認のダイアログ | ブラウザの確認（OK / キャンセル）で出す |
| 画面 | パソコンの広い画面では、左のメニュー・真ん中の列・右の「いまの空」の 3 列。キーボードで操作できる（N・J / K・Ctrl + Enter・Esc） |
| DM | 復号した本文はそのブラウザの中（localStorage）にだけ置き、開き直しても復号を頼み直さない。ログアウトで消す。共用のパソコンでは使い終わったらログアウトする |
| Marmot のグループ | グループの鍵・鍵パッケージの秘密・読めたひとことは、そのブラウザの中（IndexedDB）にだけ置く。ログアウトで消す。ほかの端末・ブラウザとは別々に参加する（履歴は移らない） |
| 通知 | アプリを閉じている間の通知（`server/`）はなし。開いている間の通知タブ・未読バッジは使える |
| キャッシュ | SQLite のキャッシュはなく、開くたびにリレーから読み直す |
| 触覚・Face ID | なし |

スマートフォンのブラウザで開き、「ホーム画面に追加」するとアプリのように全画面で開けます。

## 3-3. Mac アプリとして使う（`desktop/`）

Web 版を Electron で包んだ Mac アプリ（`Noroshi.app`）です。中身は Web 版と同じで、広い画面の 3 列表示とキーボード操作がそのまま使えます。iPhone 版のコードは使いません。

**作る（Mac で）**

```sh
git pull
npm install
cd desktop
npm install
npm run mac
```

- `desktop/dist/` に `Noroshi-1.0.0-universal.dmg` ができます（Apple シリコンと Intel のどちらの Mac でも動きます）。開いて `Noroshi` をアプリケーションフォルダに入れます
- Apple の署名（有料の Developer ID）はしていません。Apple シリコンの Mac で開けるよう、自分用の署名（ad-hoc）だけを付けています。自分の Mac で作ったものはそのまま開けることが多く、開けないときは Finder でアプリを**右クリック →「開く」**→「開く」（それでも開けないときは「システム設定 → プライバシーとセキュリティ」の下の「このまま開く」）
- 作り直さずに試すだけなら `npm start`（Web 版を作ってから、その場で開く）

**更新する（Mac で）**

```sh
bash desktop/update.sh                               # いまのブランチの最新で
bash desktop/update.sh claude/sharp-wozniak-i4cmed   # そのブランチに切り替えて
```

最新のコードを取ってきて作り直し、`/Applications/Noroshi.app` を入れ替えて開きます（.dmg は使いません）。`npm install` が書き換えた `package-lock.json` などで git が止まらないよう、手元の変更は `git stash` にしまいます。入ったかどうかは、設定 → アプリの情報 の **build**（作ったときのコードの番号と日時）で確かめられます。

取ってきたコードでこのスクリプト自体が新しくなっていたら、「このスクリプトが新しくなったので、新しいほうでやり直します」と出て、新しいほうで続きます（`scripts/iphone.sh`・`scripts/android.sh` も同じ）。

**Mac 版でできること・できないこと**

| | |
| --- | --- |
| ログイン | リモート署名（Clave などの bunker://・nostrconnect://）か、**Mac に保存**（秘密鍵を Mac のキーチェーンで守って保存し、アプリを開いたあと最初に使うときに Touch ID で確かめる）。ブラウザ拡張（nos2x・Alby）は使えない |
| 通知 | アプリを見ていないあいだに届いた通知・DM を Mac の通知で知らせる（設定の「通知」の切り替えに従う。DM の本文は出さない）。押すとその画面が開く |
| Dock | 未読の数（通知の新着＋DM の未読）をアイコンに出す |
| リンク | Mac の既定のブラウザで開く（アプリの中にほかのサイトは開かない） |
| 更新 | `bash desktop/update.sh`（下の「更新する」）。アプリに同梱しているので、Vercel の更新では変わらない |

**守っていること**：画面からは Node.js を使えません（Electron の contextIsolation・sandbox）。公開中の Web 版と同じ CSP を付けます（`vercel.json` から書き出す）。秘密鍵はキーチェーンが使えないときは保存しません（平文では置かない）。ログアウトすると、保存した鍵も消えます。
鍵・通知・Dock の窓口は、このアプリの画面（`app://noroshi` のいちばん上の枠）からの頼みだけに答えます。webview・新しいウィンドウ・ほかのサイトへの移動は、どの画面でも断ります。作ったアプリ（`.app`）は、自動の確認のための環境変数（`NOROSHI_APP_DIR` など）を読みません。Electron の fuses で、`ELECTRON_RUN_AS_NODE`・`NODE_OPTIONS`・`--inspect` を効かなくし、Cookie を暗号化し、アプリは `app.asar` からだけ読み込みます。

**自動の確認**：`npm run e2e:desktop`（Mac では そのまま、Linux では `xvfb-run -a npm run e2e:desktop`）。先に `cd desktop && npm install`。ログイン画面・鍵の保存と開き直し・ログアウトで鍵が消える・リンクを外に出す・見ていないあいだの DM の通知と Dock の数を確かめます。Touch ID と通知センターの見た目は Mac の実機で確かめてください。

**Touch ID が使えないとき**：鍵を保存したときに Touch ID が使えた Mac では、あとで Touch ID を出せない（指紋の失敗が続いてロックされた・ふたを閉じて外のモニターで使っている）と、鍵を開きません（前は確かめずに開いていました）。Mac をロックしてパスワードで解除するか、ふたを開けてください。なお、このアプリは自分用の署名（ad-hoc）で、アプリの中身（asar）の改ざんの確かめも入れていないので、同じ Mac のあなたの権限で動く悪いソフトから鍵を守り切ることはできません。

## 3-4. Android に入れる

同じコードから Android 版も作れます（2026-10-25 に足しました）。Google Play には出さず、APK（Android のアプリのファイル）を端末に直接入れます。Google の開発者登録は要りません。

> まだ Android の実機・エミュレーターで動かしていません。作業環境から Android の SDK を取れないため、確かめたのは「Android のネイティブのプロジェクトを作れる（`expo prebuild`）」「Android 用の JavaScript を最後まで束ねられる（`expo export --platform android`）」「型チェック・Lint・Web 版の自動の確認が通る」までです。`scripts/android.sh` も、adb・Gradle を置き換えのコマンドにして流れを確かめただけです。

### いちばん簡単：更新のスクリプト（Mac で）

```sh
bash scripts/android.sh
```

USB でつないだ Android に、main の最新を作って入れます（下の「Mac につないだ Android に入れる」）。ブランチを指定するときは `bash scripts/android.sh <ブランチ>`、手元のコードのままなら `--here`。端末をつながずに作るときは、下の「EAS Build で…」。iPhone は `bash scripts/iphone.sh`、Mac アプリは `bash desktop/update.sh main` が同じ役目です。

### EAS Build で APK を作る（Android Studio なし・いちばん簡単）

1. 3 章の「準備」の 2 と同じく、Expo にログインする（このプロジェクトはもう EAS につながっています）
2. `app.json` の `android.package` は `com.matthew.noroshi`。変えない（Zapstore で別のアプリになる）
3. ビルドする（Expo のサーバーで作るので、パソコンに Android の道具は要りません。15 分ほど）

   ```sh
   npx eas-cli@latest build --platform android --profile android-apk
   ```

   初回は「Android の署名の鍵を作りますか？」と聞かれるので「はい」。鍵は EAS が覚えておき、次からも同じ鍵で作ります
4. 終わると APK のダウンロード URL と QR コードが出ます。Android 端末でその URL を開いて APK を落とし、開いて入れます。「この提供元のアプリを許可」を聞かれたら、ダウンロードに使ったアプリ（Chrome など）に許可します
5. 更新するときは、もう一度 3〜4。上書きで入るので、ログインや設定はそのままです

EAS に送るファイルは `.easignore` で絞っています（Mac 版の `desktop/` と通知サーバーの `server/` は送らない）。

`android-apk` は普段使いの版（アプリの中にプログラムがまるごと入る）です。開発中に `npx expo start` とつないで使うときは `--profile development` で作ります。

### Zapstore に出す（2026-11-26 から）

Android 版は Nostr のアプリストア [Zapstore](https://zapstore.dev) で配ります。道具は **zsp**（[zapstore/zsp](https://github.com/zapstore/zsp)）、設定は `zapstore.yaml`。出す人は本人の Nostr のアカウントで、Zapstore はアプリをパッケージ名（`com.matthew.noroshi`）で見分けます。

- **パッケージ名と署名の鍵（EAS が預かっている `android-apk` の鍵）は、もう変えない**。変えると別のアプリになり、入れた人に更新が届かない
- Zapstore に出すのは EAS の鍵で署名した APK だけ。`scripts/android.sh`（この Mac の鍵）で入れた端末には上書きできないので、自分の端末も Zapstore 版に入れ替える
- 秘密のもの（キーストア・そのパスワード・`SIGN_WITH`）は、リポジトリにも、Claude などの道具にも渡さない。自分のターミナルで打つ

**最初の 1 回だけ**

1. zsp を入れる（Apple シリコンの Mac）
   ```sh
   gh release download v2.0.1 -R zapstore/zsp -p 'zsp-2.0.1-darwin-arm64' -D /tmp/zsp
   shasum -a 256 /tmp/zsp/zsp-2.0.1-darwin-arm64   # 99018fb9744e5ace2b44557550dc333496239912c0e9b1137266d4922c803346 と同じか
   install -m 755 /tmp/zsp/zsp-2.0.1-darwin-arm64 ~/.local/bin/zsp && zsp -v
   ```
2. EAS から署名の鍵（キーストア）を落とす：`npx eas-cli@latest credentials -p android` → `android-apk` → Keystore → Download。パスワードも表示される。**リポジトリの外**（`~/.noroshi/zapstore/` など）に置く
3. 「このアプリは自分のもの」という証明（NIP-C1）を作る：このフォルダーで `zsp` を（何も付けずに）実行し、案内にしたがって 2 のキーストアを渡す。キーストアを使うのはこのときだけ（`zsp publish` は読まない）。証明は 2 年ほど有効で、切れる 30 日前から `zsp` が作り直す

**出す（新しい版のたびに）**

4. APK を作る：`npx eas-cli@latest build --platform android --profile android-apk`（versionCode は EAS が自動で増やす。前に出したものより大きくないと Zapstore が断る）
5. できた APK を `zapstore-build/noroshi.apk` に置く（このフォルダーは Git に入れない）
6. 署名の方法を、自分のターミナルでだけ入れる。おすすめは署名アプリの bunker://（Amber・nsec.app など）
   ```sh
   export SIGN_WITH='bunker://…'
   zsp check      # Zapstore の目録リレーを読むだけ。うまくいかないときに先に見る
   zsp publish
   ```
   `.env` に書くときは、自分だけが読める形（`chmod 600`）にする。zsp はほかの人も読める `.env` を断る。16 進数の鍵・ブラウザ拡張の署名は使えない
7. Zapstore アプリで「Noroshi」をさがして、出ているかを確かめる

1 つの APK に arm64-v8a が入っていればよい（EAS の APK は入っている）。新しい公開鍵は Zapstore の信頼の確かめで断られやすいので、投稿の履歴がある本人のアカウントで出す。

### Mac につないだ Android に入れる（`scripts/android.sh`）

iPhone の `scripts/iphone.sh` と同じく、Mac に USB でつないだ Android に 1 回で入れます。Expo のサーバーは使いません。

**最初の 1 回だけ**

1. Mac に [Android Studio](https://developer.android.com/studio) を入れて一度開き、最初の案内（Setup Wizard）を「Standard」のまま進める（Android SDK が入り、ライセンスに同意する）
2. Java 21 を入れる：`brew install openjdk@21`（Android Studio に入っている Java は 25 で、ネイティブの部品を作るところで止まるため。入っていなければ、スクリプトが入れるかを聞きます）
3. Android の「設定 → デバイス情報（端末情報）」の「ビルド番号」を 7 回押して「開発者向けオプション」を出し、その中の「USB デバッグ」をオンにする（Galaxy は「設定 → 端末情報 → ソフトウェア情報」に「ビルド番号」がある）
4. Android を USB で Mac につなぎ、Android に出る「USB デバッグを許可しますか？」で「このパソコンからの USB デバッグを常に許可する」にチェックを入れて「許可」

**入れる（入れ直す）**

5. Android のロックを外し、ターミナルでこのフォルダーに入って実行する
   ```sh
   bash scripts/android.sh
   ```
   - main の最新を取ってきて、部品を入れ、Android のプロジェクトを作り直し（`expo prebuild --clean`）、つないでいる Android に入れて開くところまで、1 回で行います。**初回は 20〜40 分**（Android の道具と部品を 3GB ほど取ってくる）、2 回目からは数分です
   - 先に Mac の準備（Node.js・Android SDK・adb・ライセンス・Java）と、つないでいる Android を確かめ、足りないものがあれば何をすればよいかを日本語で出して止まります。Android が何台もつながっていれば、番号で選びます
   - アプリの中にプログラムがまるごと入るので、**Mac がなくても使えます**。iPhone のような 7 日の期限もありません
   - ほかのブランチで入れるとき：`bash scripts/android.sh <ブランチ名>`。手元のコードのまま入れるとき：`bash scripts/android.sh --here`。開発用（`npx expo start` とつないで使う）：`--dev`
   - 入れ終わると、設定 → アプリの情報 の「build」に、作ったコードの番号が出ます
   - 作るのは、つないだ端末の CPU（多くは arm64-v8a）の分だけです（4 種類ぶん作るより早い）
   - パッケージ名は `.env` に `ANDROID_PACKAGE=com.自分の名前.noroshi` と書いても変えられます

**署名の鍵**：初めて実行したときに、この Mac だけの署名の鍵を `~/.noroshi/android/` に作り、いつもその鍵で作ります（リポジトリには入れません）。Expo のひな形のままだと、だれでも持っている開発用の鍵で署名するので、その鍵で作った「Noroshi のふりをしたアプリ」も上書きで入ってしまうためです。この鍵を消したり、ほかの Mac・EAS Build で作ったものに替えたりすると、上書きできず、一度アプリを消してから入れることになります（スクリプトが確かめてから消します）。

**うまくいかないとき**

| 出たメッセージ | すること |
| --- | --- |
| Android が見つかりません | ケーブル（充電だけのものでは見つからない）・ロック・USB デバッグを確かめる。USB の使い方を聞かれたら「ファイル転送」 |
| USB デバッグを許可していません | Android のロックを外し、「USB デバッグを許可しますか？」で「許可」。出ないときは「開発者向けオプション」の「USB デバッグ承認の取り消し」→ ケーブルを抜き差し |
| 前に入れた Noroshi は…上書きできません | EAS Build・ほかのパソコンで作ったものが入っています。消して入れ直すかを聞くので、nsec を控えてから「y」。消すとログイン・設定・端末に保存した DM の記録も消えます |
| INSTALL_FAILED_USER_RESTRICTED | 「開発者向けオプション」の「USB 経由でインストール」をオンに（Xiaomi・Redmi・POCO は Mi アカウントでのログインが要ることがある） |
| Play プロテクトにブロックされた | Android に出た確認で「詳細」→「このままインストール」 |
| A restricted method in java.lang.System has been called | Java が新しすぎます（22 から）。`brew install openjdk@21` のあと、`unset JAVA_HOME` してからもう一度 |
| Library not loaded: /opt/homebrew/opt/fmt/lib/libfmt… | Homebrew の ccache が壊れています。スクリプトは使わずに作りますが、直すときは `brew reinstall ccache` |
| licences have not been accepted | Android Studio の「Settings… → Languages & Frameworks → Android SDK」→「SDK Tools」で「NDK (Side by side)」と「CMake」を入れ、ライセンスに「Accept」 |

- スクリプトを使わずに入れるときは、`npm install` → `npx expo prebuild --platform android --clean` → `npx expo run:android --device --variant release` の順に実行します（この方法は開発用の鍵で署名します。スクリプトで入れたものの上には上書きできません）

### iPhone 版とのちがい

| | iPhone | Android |
| --- | --- | --- |
| アプリ内保存の鍵 | Keychain＋Face ID | Android Keystore で暗号化して保存＋指紋・顔の認証。指紋か顔（強い認証として扱われるもの）を登録していないと保存できません。指紋・顔の登録を変えると保存した鍵は読めなくなるので、nsec でログインし直します |
| リモート署名 | Clave など | [Amber](https://github.com/greenart7c3/Amber) など（NIP-46 の `bunker://` か `nostrconnect://`）。Amber 独自の呼び出し方（NIP-55）には対応していません |
| アプリを閉じている間の通知 | ntfy | ntfy（Google Play・F-Droid）。Expo Push は Firebase の設定（`google-services.json`）が要るので、まだ使えません |
| 戻る | 左端からのスワイプ | 戻るボタン・戻るジェスチャー（重ねて開いたメニューや画像は、先に閉じる） |
| バックアップ | — | Google ドライブへの自動バックアップは切っています（復号した DM を端末の外に出さないため）。機種変更のときは nsec を控えておき、ログインし直します |

アイコンは `python3 scripts/make-app-icons.py` で `assets/android/` にも書き出します（形が変わるアイコン、テーマアイコン、通知の小さなアイコン）。

## 3-5. 使い方のサイトを Nostr に上げる（自分の Mac で）

サイトは自分のアカウントで署名して、Blossom（ファイル）とリレー（場所の一覧、kind 15128）に置く。作業環境からは公開のリレー・Blossom につながらないので、上げるのは本人の Mac で行う。秘密鍵は打ち込まず、署名アプリ（Clave・nsec.app など）の bunker:// でつなぐ。

1. nsyte を入れる：

   ```bash
   curl -fsSL https://nsyte.run/get/install.sh | bash
   ```

2. 署名アプリでつなぐ（bunker:// は署名アプリの「接続」からコピー）：

   ```bash
   nsyte bunker connect 'bunker://…'
   ```

3. 上げる（npub は署名した自分のもの）：

   ```bash
   npm run site:deploy -- npub1…
   ```

4. `src/config/helpSite.json` に npub が書かれるので、コミットしてアプリを作り直す。左上の Noroshi から `https://<npub>.nsite.lol/` が開くようになる

置き場所（リレー・Blossom サーバー）は `site/.nsite/config.json`。文を変えるときは `src/help/guide.json` を直して `npm run site:build`（アプリの中の「使い方」も同じ文になる）。

## 4. 通知サーバーの起動方法

アプリを閉じている間の いいね・返信・メンション・リポスト・Zap・DM を iPhone に知らせる小さなサーバーです。
リレーを常時見張るので、**つけっぱなしにできるパソコンや小さな VPS** に置きます（Vercel のようなサーバーレスは向きません）。

届け方は 2 つあります。

| 方式 | 必要なもの | 通知の見え方 |
| --- | --- | --- |
| **ntfy（いまはこちら）** | iPhone の [ntfy](https://ntfy.sh) アプリ（無料） | ntfy のアプリから届く。タップすると Noroshi が開く |
| Expo Push | Apple Developer Program（有料）と EAS Build | Noroshi のアイコンで届く |

### ntfy で受け取る（Apple Developer Program なし）

サーバーはリレーと ntfy.sh に**外向きにつなぐだけ**なので、ルーターの設定やインターネットへの公開は要りません。

1. パソコンに [Node.js](https://nodejs.org/ja) の 22 以上（LTS）を入れる
2. 通知サーバーを用意する
   ```sh
   cd server
   npm install
   cp .env.example .env      # Windows の PowerShell なら copy .env.example .env
   ```
3. `.env` の `WATCH_PUBKEY=` に自分の npub を書く（秘密鍵 nsec は書かない）
4. 起動する
   ```sh
   npm start
   ```
   `[ntfy] https://ntfy.sh/noroshi-… に送ります` と出ます（**トピック名**はログに先頭 8 文字だけ出します）。トピック名の全部は `data/ntfy-topic.txt` に保存されています（`.env` の `NTFY_TOPIC` に書いたときはその値）
5. iPhone に ntfy アプリを入れ、「＋」→ トピック名を入力して購読する（サーバーは ntfy.sh のまま）。通知を許可する
6. 別の画面で `npm run test-ntfy` を実行し、「Noroshi の通知テスト」が届けば完了

- トピック名を知っている人は通知を読めます。人に教えないでください（DM の本文はもともと載りません）
- ntfy.sh は通知の文面（誰がいいねしたか、Zap の金額など）を読めます。気になるなら、ntfy.sh の**予約トピック＋アクセストークン**（`NTFY_TOKEN`。有料プラン）か、**自分で立てた ntfy**（`NTFY_SERVER`）を勧めます
- 届ける種類は `.env` の `NOTIFY_TYPES`（例 `reply,mention,zap,dm`）で選べます
- `NOTIFY_FOLLOWS_ONLY=1` にすると、フォローしている人（kind 3、1 時間ごとに取り直す）からの反応だけ届きます。DM は差出人がわからないので全部届きます。フォロー一覧が取れないあいだは届きません
- 自分のリレー一覧（NIP-65）と DM 用リレー（kind 10050）も自動で探して見張ります
- 通知をタップすると Noroshi の該当の投稿が開きます（`APP_SCHEME`。アプリを入れていないと開きません）

### Windows でつけっぱなしにする

- **自動で起動**：「タスク スケジューラ」→「基本タスクの作成」→ トリガー「ログオン時」→ 操作「プログラムの開始」
  - プログラム：`C:\Program Files\nodejs\npm.cmd`
  - 引数：`start`
  - 開始（作業フォルダー）：`server` フォルダーの場所（例 `C:\Users\あなた\nostr-client\server`）
  - 作成後にタスクのプロパティで「ユーザーがログオンしているかどうかにかかわらず実行する」にすると、ログオン前から動きます
- **スリープさせない**：設定 → システム → 電源 → 「画面とスリープ」で、電源接続時のスリープを「なし」に（画面は消えても大丈夫）
- **止まっていないか見る**：ブラウザで `http://localhost:8787/health` を開き `{"ok":true}` が出れば動いています
- **落ちたら起動し直す**：想定外のエラーが起きると、サーバーは記録して終了します（終了コード 1）。タスクのプロパティ →「設定」タブ →「タスクが失敗した場合の再起動の間隔」をオンにしておくと、自動で起動し直ります
- パソコンを再起動したあと、`npm run test-ntfy` で届くか確かめると安心です

### Expo Push で受け取る（Apple Developer Program に入ったとき）

```sh
cd server
npm install
cp .env.example .env   # API_KEY などを書く
npm start
```

- `http://<サーバー>:8787/health` が `{"ok":true}` を返せば動いています
- ntfy と一緒に使うときは、サーバーの `.env` に `EXPO_PUSH=1` を書きます（書かないと、端末の登録を受け付けません）
- 家の外から登録するとき（https の手前にリバースプロキシを置くときなど）は、`.env` の `PUBLIC_URL` に外から見える URL（例 `https://notify.example.com`。アプリの `EXPO_PUBLIC_NOTIFY_SERVER_URL` と同じもの）を書きます。書かないと、このパソコン・家の中の IP（`http://192.168.x.x:8787` など）あての登録だけを受け付けます
- アプリ側の `.env` に `EXPO_PUBLIC_NOTIFY_SERVER_URL`（例 `https://notify.example.com`）と、サーバーと同じ `EXPO_PUBLIC_NOTIFY_API_KEY` を書いてビルドし直すと、ログイン時に端末が登録されます。登録には、その公開鍵で署名した NIP-98（kind 27235）を付けるので、**署名方式でログインしたアカウントだけ**が登録できます（読み取り専用では登録できません）
- 通知の種類ごとのオン・オフは、アプリの「設定 → プッシュ通知」で変えるとサーバーにも反映されます
- iPhone から届くよう、インターネットに公開する場合は HTTPS（Caddy・Cloudflare Tunnel・Tailscale Funnel など）を前に置いてください
- ntfy と同時に使うこともできます

### 共通

- サーバーが持つのは公開鍵・端末トークン・見張るリレーだけです。秘密鍵は持たず、DM は暗号文のまま（本文を通知に載せない）
- 同じイベントは 1 回だけ通知します。起動する前に届いていたものは通知しません
- リレーから届いたイベントは**署名をすべて確かめます**（NDK の既定だと、途中から一部しか確かめなくなるので固定しています）。署名の壊れたものは通知しません
- **Zap**（kind 9735）は、レシートの署名者が自分の LNURL（プロフィールの lud16 / lud06 の先の `nostrPubkey`、1 時間おぼえる）と合うときだけ、送り主と金額を出します。合わないレシートは捨て、確かめられないとき（プロフィールや LNURL が取れない）は「Zap が届いたかもしれません」とだけ知らせます
- **多すぎる通知はしぼります**：送り主ごとに 1 分 3 件・1 時間 20 件、全体で 1 時間 60 件まで。同じ投稿への いいね は、最初の 1 件だけすぐ届き、5 分のあいだに続いたぶんは「〇〇さんほか N 人がいいねしました」の 1 件にまとめます
- 名前（kind 0）は制御文字を消して 24 文字まで。DM では名前を引きません。通知のリンクに使う投稿 ID は 64 桁の hex のときだけ使います
- リレーが切れてつなぎ直したときと、5 分ごとの見回りで、購読を作り直します（最後に見たイベントの 60 秒前から。同じものは 1 回だけ）
- 端末の登録（Expo Push）は、1 つの公開鍵に 5 台・全体で 200 台まで。**その公開鍵の秘密鍵で署名した要求（NIP-98）だけ**を受け付けます（ほかの人の公開鍵で登録して、その人の通知の枠を埋める・通知を横取りする、をさせない）。`API_KEY` は `X-Api-Key` で送る追加の合言葉で、アプリに入るので秘密にはなりません
- ブラウザのページからの登録（`Origin` のある要求・JSON でない要求）は断ります。同じ所からの要求は 1 分に 20 回まで（リバースプロキシの後ろでは `.env` に `TRUST_PROXY=1` を書くと、プロキシが足した `X-Forwarded-For` の右端で数えます）
- 鍵はだれでも作れるので、そのままでは知らない人が 200 台の枠を埋められます。自分と仲間だけで使うなら、`.env` の `ALLOWED_PUBKEYS` に登録してよい公開鍵（16 進数、カンマ区切り）を書いてください。60 日（`REGISTRATION_TTL_DAYS`）登録し直していない端末は外します（アプリは 7 日ごとに登録し直します）
- 見張るリレーとして受け付けるのは `wss://` の公開ホスト（256 文字まで、ポートは 443 だけ。IP・localhost は不可）で、名前を引いて家の中・このパソコンのアドレスを指すものも断ります。端末から足せるリレーは全体で 50 個まで。開発用リレー（`ws://localhost`）を登録したいときは `.env` に `DEV_RELAY=1` を書きます（公開するサーバーではオフ）
- NDK は確かめた署名を id だけで覚えているので、id を使い回した偽物（偽の Zap の受領・偽のプロフィール）が通っていました。id を中身から計算し直して確かめます（`src/eventId.js`）
- 通知の上限は**受け取る人ごと**（1 時間 60 件、DM は 20 件）です。ある人へのいたずらで、ほかの人の通知まで止まりません
- LNURL の問い合わせは転送（redirect）を受けず、64KB より大きい返事は読みません。ntfy・Expo への送信は 10 秒で打ち切ります
- 通知の本文から、文字の向きを変える記号や見えない文字を取り除きます
- 登録と送信済みの記録（`data/state.json`）は 0.5 秒まとめて書き、終了時（Ctrl+C・SIGTERM）に書き切ります。`state.json` と `ntfy-topic.txt` は、このパソコンのほかの利用者には読めない権限（600）で書きます
- テスト：`npm test`（ルートで `npm install` 済みなら、開発用リレーを使った結合テストも走ります）。ライブラリの既知の問題は `npm run audit`（インターネットが要ります）で確かめられます。Node.js は 22.9 以上

### ラジオたいそう皆勤賞の見張り番（`npm run taiso`）

> 2026-11-26 に、アプリからラジオたいそうのカードと皆勤賞の画面を外した。見張り番（`server/src/taiso*.js`）は残しているが、いまは動かさない。

朝 5〜10 時（日本時間）に 10 日続けて投稿した人に、公式アカウントの名前で「ラジオたいそう皆勤賞」のバッジ（NIP-58）を贈ります。アプリのハンコのカードに「あと何日」が出ます。通知サーバーとは別に動かします。

- **参加**：公式アカウントをフォローしている人。**数える**：このサーバーに朝に届いた投稿（kind 1）。投稿の時刻と届いた時刻が 10 分より離れているもの（昔の日付に書き換えたもの）は数えません。そのため、サーバーを朝のあいだ動かしておく必要があります
- **ずる対策**：プロフィールがあり、公式アカウントがフォローしているか、公式アカウントのフォローの人が `TAISO_MIN_TRUST` 人（初めは 2 人）以上フォローしている人だけに贈ります。皆勤賞は 1 人 1 回です
- **sats**：アプリの中では「投稿で sats がもらえる」とは書きません（App Store のガイドライン 3.1.5）。公式アカウントでログインすると、マイページのハンコのカードの「皆勤賞の人（おめでとう Zap）」から、もらった人の一覧を開いて手で Zap できます
- **鍵**：公式アカウントの秘密鍵（nsec）はサーバーに置きません。署名は公式アカウントの署名アプリ（nsec.app・Amber など）に bunker:// で頼みます。サーバーは署名アプリとやりとりするためだけの鍵（`data/taiso-client.key`）を作ります。署名アプリで、このサーバーからの kind 8（バッジを贈る）と kind 30009・24242（はじめの準備）を「いつも許可」にしておくと、自動で贈れます

はじめの準備：

1. 公式アカウントを作り（Noroshi の「新しく作る」でよい）、その npub を **アプリの `src/config/taiso.json` の `official`** と、**`server/.env` の `TAISO_OFFICIAL`** に書く。アプリはコミットして、TestFlight・Vercel に出し直す
2. 公式アカウントを署名アプリ（nsec.app など）に入れ、bunker:// の接続の文字列を `server/.env` の `TAISO_BUNKER` に書く（Git に入れない）
3. バッジを作る（1 回だけ。絵は `assets/badges/radio-taiso.png` を Blossom に上げて使う）

   ```bash
   cd server && npm run taiso:setup
   ```

4. 見張り番を動かす（つけっぱなしにする。Windows なら上の「つけっぱなしにする」と同じ手順で、`npm start` の代わりに `npm run taiso`）

   ```bash
   cd server && npm run taiso
   ```

`TAISO_BUNKER` を書かないと、贈る人を `data/taiso-pending.json` に書き出すだけです（アプリの「バッジを贈る」から手で贈れます）。記録は `data/taiso.json`。何日で皆勤賞にするかは、サーバーの `TAISO_DAYS` とアプリの `src/config/taiso.json` の `days` を同じにします。

## 5. フォルダ構成

```
src/
  app/                画面（Expo Router。ファイル＝画面）
    (tabs)/           下部メニューの 4 画面（Feed / DM / Alerts / Me）
    thread/[id]       スレッド
    user/[pubkey]     ユーザー
    dm/[pubkey]       DM 会話
    marmot/           Marmot のグループ（一覧と招待・作る・会話・メンバーと設定）
    tag/[tag]         ハッシュタグの一覧
    article/[naddr]   長文記事（NIP-23）
    reactions/[id]    反応した人の一覧
    follows/[pubkey]  フォロー中・フォロワーの一覧
    qr/[pubkey]       プロフィールの QR コード
    bookmarks.tsx     ブックマークの一覧
    account-add.tsx   アカウントの追加（中身は login.tsx）
    compose.tsx       投稿作成（新規・返信・引用）
    search.tsx        検索
    profile-edit.tsx  自分のプロフィールの編集
    zap.tsx           Zap のシート
    settings.tsx      設定
    login.tsx         ログイン（はじめては利用規約への同意から）
    legal.tsx         利用規約・プライバシーポリシー
  components/         部品（Window, TabBar と炎の投稿ボタン, SkyHeader, EmojiPicker, Delivery, Button, Avatar など）
    icons/            線のアイコン
    note/             投稿の 1 行、本文、画像、長押しメニュー
    plaza/            広場（アバター・吹き出し・会話のパネル・地面。plazaModel.ts が計算だけのところ）
    overlay/          下から出るメニュー、結果の表示（トースト）
  theme/              ライト／ダークの色トークンとフォント
  nostr/              NDK の初期化、のろしスタンプ（stamps/）、タイムライン、署名者、書き込み操作、DM、通知、Zap、ミュート、名簿（名前で探す）
    marmot/           Marmot（MLS のグループチャット）：marmot-ts とのつなぎ（engine・network・signer・保存・関所・iPhone 用の暗号の部品）
  config/             リレー・フィード・通知サーバーの設定
  lib/                設定の保存、Keychain、効果音と触覚、表示用の整形
  legal/legal.json    利用規約・プライバシーポリシーの文（アプリの中と public/terms.html・privacy.html）
  help/guide.json     使い方の文（はじめてのガイド・アプリの中の「使い方」・解説サイト）
  config/helpSite.json 解説サイトを上げた人の npub（scripts/deploy-site.sh が書く）
public/               Web 版の index.html のひな形と manifest、利用規約・プライバシーポリシーのページ（そのまま公開される）
vercel.json           Web 版を Vercel で公開するときの設定
.eas/workflows/      main に入ったら TestFlight に届ける（testflight.yml、EAS Workflows。3 章）
server/               通知サーバー（Node.js + NDK。ntfy か Expo Push で届ける）
site/                 使い方の解説サイト（dist/ を nsite として Nostr に上げる。.nsite/config.json は置き場所）
docs/
  roadmap.md          機能追加のロードマップ（フェーズごとの計画と進み具合）
  custom-events.md    Noroshi だけの kind・タグの仕様
  credits.md          素材とライセンスの記録
tests/unit/           ユニットテスト（npm run test:unit。画面を持たない計算の部品）
scripts/
  dev-relay.mjs       開発用のローカルリレー（サンプルデータ入り）
  e2e/run.mjs         自動の確認（npm run e2e）。Web 版をブラウザで動かして確かめる
  marmot-check.mjs    Marmot のつなぎの確認（npm run check:marmot）。iPhone 用の暗号の部品・保存・関所を Node の上で確かめる
  make-sounds.mjs     効果音（assets/sounds）を作り直す
  make-help-site.mjs  解説サイト（site/dist）を src/help/guide.json から作る
  deploy-site.sh      解説サイトを nsyte で Nostr に上げる（自分の Mac で）
  make-icon-art.mjs   アイコンの原本の SVG を PNG にする
  make-app-icons.py   アイコン（iPhone・Web・Android・Mac）を assets/icon/noroshi-art.png から作り直す
  stamps/             のろしスタンプの絵（art.mjs）と PNG の書き出し（render.mjs）
  make-stamp-module.mjs  assets/stamps の PNG から src/nostr/stamps/data.ts を作る
  make-legal-pages.mjs   src/legal/legal.json から public/terms.html・privacy.html を作る
  testflight-check.mjs   TestFlight に送る前の点検（npm run testflight:check）
  eas-update.mjs      ビルドし直さずに直しを届ける（npm run update）
  iphone.sh           無料の Apple ID で、Mac につないだ iPhone に入れる（npm run iphone）
  android.sh          Mac につないだ Android に入れる（npm run android:device）
```

## 6. 鍵と秘密の扱い（CLAUDE.md 4章）

- **リモート署名（推奨）**：秘密鍵はアプリに来ません。NIP-46 の接続情報（このアプリ用の使い捨て鍵と secret）だけを、iPhone は Keychain、Mac アプリはキーチェーンで暗号化したファイル、ブラウザの Web 版は localStorage に保存します
- **アプリ内保存**：nsec は Keychain に「生体認証が必要」な項目として保存し、Face ID で取り出します。既定では**アプリを開いたときに 1 回だけ**取り出してメモリに置き、10 分以上アプリを閉じていたら手放します（次に使うときにまた Face ID）。設定 → アカウントの「Face ID はアプリを開いたときに 1 回だけ」をオフにすると、署名のたびに確かめます（1 回の操作で何度も出ないよう、30 秒だけ使い回します）。ログアウトで消します
- **NWC 接続文字列**：Keychain にだけ保存します
- **新しく作る**：鍵は NDK（`NDKPrivateKeySigner.generate()`）で作り、画面に出して控えてもらいます。ログ・AsyncStorage には入れず、iPhone は Keychain（アプリ内保存と同じ）、Web 版は下のとおり
- **Web 版**：ブラウザ拡張（NIP-07）では秘密鍵はサイトに来ません。nsec は、「このブラウザに保存する」を選んだときだけ、パスワードで暗号化した形（NIP-49 ncryptsec、暗号化は NDK＝nostr-tools）で localStorage に置きます。選ばなければメモリにだけ置きます。NWC の接続文字列はメモリにだけ置き、保存しません（再読み込みで消えます）。ログインの記録（どのアカウントか・リモート署名の接続情報）と、復号した DM の本文（iPhone 版の SQLite と同じ扱い）はブラウザの localStorage に置き、ログアウトで DM を消します
- **Marmot のグループ**：グループの鍵（MLS の状態）・鍵パッケージの秘密・読めたひとことは、端末の中（iPhone・Android は SQLite、Web・Mac は IndexedDB）にだけ置き、ログアウトで消します。Nostr の秘密鍵は使いません（招待の封と、鍵パッケージの署名だけを、いまの署名方式に頼みます）
- 署名・暗号化（NIP-44 / NIP-04 / NIP-59）はすべて NDK に任せ、自前で実装していません
- 復号した DM は端末内の SQLite にだけ保存し、ログアウトで消します
- 画像のアップロード（Blossom）の認可イベント（kind 24242）も NDK で署名します（何枚か選んだときは、x タグを並べて 1 回の署名にまとめます。BUD-11）。写真は送る前に長い辺 2048 まで縮め、写真の中の情報（撮った場所など）を落とします。ファイルの SHA-256 は @noble/hashes で計算します。投稿・プロフィールに添えた画像・動画は誰でも見られます。DM の写真・動画は端末の中で暗号化してから置きます（鍵は暗号化された DM の中にだけ書きます）

## 7. 技術メモ

- **Expo SDK 57**（React Native 0.86）。SDK 58 は作業時点で公開直後で、依存パッケージがそろっていなかったため見送り
- **NDK Mobile** は `@nostr-dev-kit/ndk-mobile` から `@nostr-dev-kit/mobile` に名前が変わっています。
  宣言上は Expo 53 向けのため、`package.json` の `overrides` で expo-sqlite などを SDK 57 のものにそろえています
- フックは NDK Mobile が中身をそのまま再出力している `@nostr-dev-kit/react` から読み込んでいます（Web 版で SQLite を読み込まないため）。
  SQLite キャッシュと Keychain へのログイン保存は NDK Mobile のものを使います
- 色は `src/theme/themes.ts` にまとめ、NativeWind の CSS 変数（`vars()`）でテーマを切り替えています
- 画面の動きは Reanimated で作り、「視差効果を減らす」がオンなら止めます
- 投稿は `calculateRelaySetFromEvent`（NIP-65 のアウトボックス）で送り先を決め、リレーごとの `relay:published` / `relay:publish:failed` を受けて「届いた」表示にしています

## 8. 使っているライブラリとライセンス

| 名前 | 用途 | ライセンス |
| --- | --- | --- |
| [Expo](https://github.com/expo/expo)（expo-router, expo-image, expo-sqlite, expo-secure-store, expo-font, expo-haptics, expo-notifications, expo-audio, expo-clipboard, expo-device ほか） | アプリの土台・Keychain・触覚・通知・効果音 | MIT |
| [React Native](https://github.com/facebook/react-native) | アプリの土台 | MIT |
| [NDK / NDK Mobile](https://github.com/nostr-dev-kit/ndk)（@nostr-dev-kit/ndk, mobile, react, wallet, sync） | Nostr の処理・NWC | MIT |
| [cashu-ts](https://github.com/cashubtc/cashu-ts)、@cashu/crypto | NDK のウォレット機能が必要とする | MIT |
| [NativeWind](https://github.com/nativewind/nativewind) | スタイル（Tailwind） | MIT |
| [FlashList](https://github.com/Shopify/flash-list) | タイムラインの描画 | MIT |
| [react-native-svg](https://github.com/software-mansion/react-native-svg) | 空と狼煙、アイコン、QR コード | MIT |
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | プロフィールの QR コード（JavaScript だけで作り、react-native-svg で描く） | MIT |
| expo-image-picker、expo-video、expo-image-manipulator（Expo の一部） | 写真・動画の選択、動画の再生、送る前に写真を縮める（iPhone・Android） | MIT |
| [@noble/hashes](https://github.com/paulmillr/noble-hashes) | アップロードするファイルの SHA-256（Blossom の決まり）、グループ DM の会話の鍵 | MIT |
| [light-bolt11-decoder](https://github.com/fiatjaf/light-bolt11-decoder) | 請求書（BOLT11）の payment_hash を読み、ウォレットの支払いの証拠（preimage）を確かめる | MIT |
| [react-native-nfc-manager](https://github.com/revtel/react-native-nfc-manager) | 名刺の交換：NFC のカード・シールに自分の名刺を書き込む・相手のカードを読む（iPhone・Android） | MIT |
| [@noble/ciphers](https://github.com/paulmillr/noble-ciphers) | DM の写真・動画の暗号化（NIP-17 kind 15 の AES-GCM。iPhone 版。ブラウザ・Mac 版は WebCrypto） | MIT |
| expo-updates（Expo の一部） | ビルドし直さずに TestFlight の版へ直しを届ける（EAS Update、`npm run update`） | MIT |
| expo-file-system（Expo の一部。Expo に最初から入っている） | DM の写真・動画を選んだファイルから読む・復号したものを端末のキャッシュに置く | MIT |
| [Reanimated](https://github.com/software-mansion/react-native-reanimated) | コマ送りの動き | MIT |
| [zustand](https://github.com/pmndrs/zustand) | 設定・状態の保存 | MIT |
| [marmot-ts](https://github.com/marmot-protocol/marmot-ts)（@internet-privacy/marmot-ts。MLS の実装 ts-mls を同梱） | Marmot のグループ（MLS を Nostr の上で使う、端から端まで暗号化したグループチャット）のプロトコルと暗号。使う人だけが、使うときに読み込む | MIT |
| [applesauce](https://github.com/hzrd149/applesauce)（applesauce-core・applesauce-common） | marmot-ts が使う Nostr の部品（型・ギフトラップ） | MIT |
| [hpke-js](https://github.com/dajiaji/hpke-js)（@hpke/core・@hpke/common・@hpke/dhkem-x25519） | MLS が使う HPKE（RFC 9180）。iPhone・Android では、WebCrypto を使わない組み合わせ（noble）でつなぐ | MIT |
| [react-native-url-polyfill](https://github.com/charpeni/react-native-url-polyfill) | iPhone・Android で、Marmot を使うときだけ WHATWG どおりの URL に替える（React Native の URL は wss:// のホスト名を読めない） | MIT |
| [@ungap/structured-clone](https://github.com/ungap/structured-clone) | iPhone・Android で、Marmot を使うときだけ structuredClone を足す | ISC |
| [moq](https://github.com/moq-dev/moq)（@moq/lite 0.1.7・@moq/publish 0.2.3・@moq/watch 0.2.3・@moq/hang 0.2.0。Nostr Nests と同じ版） | 音声ルームの声を MoQ（Media over QUIC）で運ぶ（Web 版・Mac アプリだけ。部屋に入るときに読み込む）。WebCodecs のないブラウザのための libav.js（wasm）の道は使わない | MIT または Apache-2.0 |
| [moq-ffi](https://github.com/moq-dev/moq)（iPhone 0.4.28・Android 0.4.27）と [JNA](https://github.com/java-native-access/jna) 5.19.1 | iPhone・Android で音声ルームの声を MoQ で運ぶ（`modules/moq-audio`。いまは聞くだけ）。iPhone 版は pod install のときにハッシュで確かめて取ってくる | moq-ffi：MIT または Apache-2.0／JNA：Apache-2.0 または LGPL-2.1 |
| [M PLUS Rounded 1c](https://github.com/coz-m/MPLUS_FONTS) | 見出し・名前・数字の丸ゴシック。文字スタンプの絵も Black（900）で描いた | SIL OFL 1.1 |
| [ws](https://github.com/websockets/ws)、[nostr-tools](https://github.com/nbd-wtf/nostr-tools)（開発用リレー・テストのみ） | 開発用リレー | MIT / Unlicense |
| [Playwright](https://github.com/microsoft/playwright)（開発用のみ） | 自動の確認（`npm run e2e`）でブラウザを動かす | Apache-2.0 |
| [Electron](https://github.com/electron/electron)（`desktop/`） | Mac アプリの入れ物（Web 版を包む。鍵の保存は safeStorage でキーチェーンを使う） | MIT |
| [electron-builder](https://github.com/electron-userland/electron-builder)（`desktop/`、作るときだけ） | `Noroshi.app` と `.dmg` を作る | MIT |

フォントは [@expo-google-fonts](https://github.com/expo/google-fonts) 経由で読み込んでいます。
アプリのアイコン、のろしスタンプ（`assets/stamps/`）、効果音、線のアイコン（Lucide / Feather の形を参考に手で描いたもの）は、このリポジトリで作ったものです。設定の歯車のアイコンだけは [Feather](https://github.com/feathericons/feather)（MIT）の settings のパスをそのまま使っています。
