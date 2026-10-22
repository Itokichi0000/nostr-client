<p align="center">
  <img src="assets/icon/noroshi.svg" width="128" height="128" alt="Noroshi のアイコン">
</p>

# Noroshi（のろし）

自分専用の Nostr クライアント（iPhone アプリ。同じコードを Web サイトとしても公開できる → [3-2 章](#3-2-web-サイトとして公開するvercel)）。見た目は Misskey のような一般的な SNS の形を土台に、「狼煙」の個性（時刻で変わる空、リレーの数だけ灯る狼煙、押せるのろしスタンプ）を足しています。

名前は「狼煙（のろし）」から。丘から丘へ合図を中継していく狼煙を、中央サーバーを持たずにリレーが投稿を運ぶ Nostr になぞらえています。アイコンも、手前の丘で上げた煙を奥の丘が受け継ぐ様子を描いています。
企画・仕様・作業ルールは [`CLAUDE.md`](./CLAUDE.md) にまとめてあります。

## できること

| フェーズ | 内容 |
| --- | --- |
| 1. 読む | フォローのタイムライン、プロフィール、スレッド、画像、リレー設定、ライト／ダーク |
| 2. 書く | ログイン 3 方式（リモート署名 NIP-46 / Keychain＋Face ID / 読み取り専用）、投稿・返信・メンション、いいね、リポスト、フォロー、NIP-65 リレー一覧の編集 |
| 3. DM と通知 | NIP-17 の DM（NIP-04 は受信・表示のみ）、DM 用リレー（kind 10050）の設定、通知タブ、未読バッジ、アプリを閉じている間の通知（`server/`。ntfy か Expo Push） |
| 4. Zap | NWC（NIP-47）でウォレット接続、Zap 送信（NIP-57）、受け取った Zap の表示 |
| 5. 自分専用 | フィード切り替え（フォロー / ₿トピック / 日本語 / 自分の NIP-51 人物リスト）、言葉・人のミュート（NIP-51 ミュート一覧も反映）、効果音 |

### デザインの作り直し（2026-10-20）

「元のコンセプト（Sats-OS 風のドット絵）はもう無視して、一般的な SNS のように見やすく。ただし押せるスタンプなどの個性は持たせる」という依頼で、見た目を作り直しました。

| 場所 | 見た目と、Noroshi らしいところ |
| --- | --- |
| 全体 | 丸ゴシック（M PLUS Rounded 1c）の見出し、本文は端末の標準の書体。ライト／ダーク（既定は iPhone の設定に合わせる。設定で固定もできる）。角の丸いボタンとカード |
| 下のメニュー | メニュー（自分のアイコン）・ホーム・通知・DM と、右端の**炎の投稿ボタン** |
| ホームの上 | **時刻で色が変わる空**（朝・昼・夕方・夜）。丘の上に、つながっているリレーの数だけ**狼煙が灯る**。「4/6 リレー」を押すとリレーの設定へ |
| 投稿の行 | 絵文字リアクションを横に並べ、押すとその絵文字で反応（もう一度押すと取り消し）。3 時間で 10 件以上反応があると**「のろし中」**（左の線とけむり）。リポストは**「のろしを継いだ A → B」**とつながりを出す |
| のろしスタンプ | Noroshi だけの 8 つのスタンプ（いいね・わかる・草・アツい・ZAP・あざす・おつ・みてる）。リアクションと投稿で使える。初めて使うときに自分の Blossom サーバーへ画像を置き、NIP-30 のカスタム絵文字として送るので、ほかのクライアントでも絵として見える |
| 絵文字ピッカー | 検索（「くさ」「ねこ」など日本語でも）、よく使う、最近使った、のろしスタンプ、自分の絵文字（NIP-30）、Unicode の絵文字 |
| 投稿画面 | 「のろしを上げる」を押すと、**リレーごとに丘が灯って「4 / 6 のリレーに届いた」**と見える |
| 通知 | アイコンに種類のバッジ（Zap・返信・リポスト・メンション・絵文字）、「○○ ほか 2 人がリアクション」とまとめる |
| プロフィール | **「のろし台」**：バナーがない人は、今週の投稿数だけけむりが立つ空を描く。よくもらうリアクションの上位を出す |
| DM | 丸い吹き出し。のろしスタンプは大きなスタンプとして送れる |

リレーの初期値は nostter と同じ日本語向けの 6 つ（yabu.me、r.kojira.io、relay-jp.nostr.wirednet.jp など）。このリレーにはいつもつなぎ、自分の NIP-65 リレー一覧があればそれも足します（設定で切り替え）。

### 使い勝手の改善（2026-10-20）

| 場所 | できるようになったこと |
| --- | --- |
| タイムライン | 開いたときに先頭から表示（以前は新着が画面の上に押し出されていた）。読み進めている間の新着は「↑ N new」で知らせる。引っぱって更新、タブをもう一度押すと先頭へ。同じ投稿のリポストは 1 行にまとめる。最後に見ていたフィードを覚える |
| 投稿の表示 | 名前の横に四角いアイコン（画像がない人は公開鍵から作るドット絵）。引用（nostr:nevent）を埋め込み表示、記事（naddr）・動画はカード、カスタム絵文字（NIP-30）、閲覧注意（NIP-36）、長い投稿は「続きを読む」、画像は縦横比どおり・複数枚はマス目・タップで全画面（左右にめくる、2 本指で拡大） |
| 操作 | 投稿の長押し／「⋯」でメニュー（返信、リポスト・引用、絵文字リアクション、本文・リンク・nostr: 参照のコピー、共有、ミュート、自分の投稿の削除）。♥ をもう一度押すと取り消し、長押しで絵文字。⚡ の長押しで既定の金額をすぐ Zap |
| 投稿作成 | `@` に続けて名前を打つとフォロー中の人を候補に出す（ひらがな・カタカナは区別しない）。書きかけは自動で保存。引用して投稿 |
| 検索 | 名前・NIP-05・npub・投稿 ID・#ハッシュタグ・言葉（NIP-50 の検索リレー）で探せる。ハッシュタグをタップするとタグの一覧 |
| プロフィール | バナー、NIP-05 の確認（✓）、Web サイト、ライトニングアドレス、フォロー数、「フォローされています」、npub をタップでコピー。自分のプロフィールの編集（ほかのクライアントが書いた項目は消さない） |
| DM・通知 | 会話の一覧にアイコン、新しい宛先を名前で選べる、吹き出しの長押しでコピー。通知に相手のアイコン、名前をタップでプロフィール |
| 安定性 | 表示中のエラーは真っ白にせず画面に内容を出す。フォントの読み込みが遅くても 4 秒で先に表示。設定の最後に「アプリの情報」（不具合の報告用） |

### ほかのクライアントにある機能（2026-10-20）

Damus・Amethyst・Primal・nostter・Lumilumi などにある機能をそろえました。

| 場所 | できるようになったこと |
| --- | --- |
| 投稿のメニュー | ブックマーク（NIP-51 kind 10003、マイページ →「ブックマーク」で一覧）、自分の投稿のピン留め（kind 10001、プロフィールの上に出る）、リポストの取り消し、反応した人の一覧（いいね・リポスト・Zap）、翻訳（Google 翻訳を開く）、通報（NIP-56） |
| 絵文字 | 自分の絵文字リスト（kind 10030）と絵文字セット（kind 30030）のカスタム絵文字を、投稿作成とリアクションで使える。通知にも絵文字を出す |
| 投稿の表示 | 長文記事（NIP-23）をアプリの中で読める（見出し・箇条書き・引用・コード・画像）。Lightning のインボイスは金額を出して「払う」で NWC から支払い。リンクだけの投稿はページの題名と画像のプレビュー。動画はタップでその場で再生 |
| 投稿作成 | 画像・動画を添付（Blossom サーバーへアップロード、NIP-92 imeta つき）。閲覧注意（NIP-36）を付けて投稿。カスタム絵文字の入力 |
| フィード | 「リレー」：選んだリレーに届いた投稿をすべて流す（グローバル TL。URL を足せる）。「トレンド」：nostr.band が集計した、直近 24 時間でよく反応された投稿 |
| プロフィール | フォロー中・フォロワーの一覧（そこからフォローできる）。QR コード（ほかのアプリのカメラで読むとプロフィールが開く） |
| 通知 | 引用（QUOTE）を追加。絵文字のリアクションは絵文字ごとに表示 |
| DM | 画像を送れる（公開サーバーに置かれることを毎回ことわる）。画像の URL は吹き出しの下に画像で出す |
| アカウント | 複数のアカウントでログインして、マイページ（「アカウント」）と設定から切り替えられる |
| 設定 | リンクのプレビューのオン・オフ、フォローの TL に返信を出すか、画像の置き場所（Blossom サーバー） |

画像の選択（expo-image-picker）と動画の再生（expo-video）は**ネイティブの部品**なので、使うには新しいビルド（EAS Build）が必要です。
それより前のビルドでは、動画はブラウザで開き、画像ボタンは「新しいビルドに更新してください」と出すだけで、落ちません。

### 空と狼煙の演出（2026-10-21）

| 演出 | 内容 |
| --- | --- |
| **Zap の花火** | Zap を受け取ると、ホームの空に花火が上がる（朝・昼は紙吹雪）。金額で大きさが変わり、100 sats 未満は小さく、1,000 sats 以上は 2 発、1 万 sats 以上は大玉 3 発。誰から何 sats かの札が出る。アプリを閉じていたあいだに届いた Zap も、開いたときに新しいものから 3 つまで上げる。ホーム以外を見ているあいだに届いたものは、ホームに戻ったときに上がる |
| **ブロックの流れ星** | ビットコインの新しいブロックが掘られると、空を流れ星が横切り「新しいブロック #…」の札が出る。ホームを開いているあいだだけ、1 分ごとに [mempool.space](https://mempool.space) で最新のブロック高を確かめる |
| **のろしの広がり** | 投稿がリポスト・引用で誰から誰へ伝わったかを、夜の丘に並んだ狼煙で見せる（古い順に 1 つずつ灯る）。継いだ人数・何段先まで届いたか・1 時間以内に継いだ人数と、伝わった順の一覧。開き方：投稿の「⋯」→「のろしの広がりを見る」、スレッドで開いた投稿の「N 人が継いだ」、タイムラインの「のろしを継いだ」 |

- ホームの空を**長押し**すると、花火と流れ星を試しに上げられます
- 花火・流れ星はそれぞれ「設定 → 音と演出」で切れます。「視差効果を減らす」がオンのときは動かさず、札だけ出します
- Nostr のリポストには「どこで見たか」が書かれていないので、広がりは**フォローのつながりから推しはかったもの**です。継いだ人がフォローしている人のうち、その人より前に継いだいちばん最近の人から伝わったとみなします。前に継いだ人も作者もフォローしていない人は「つながり不明」（点線）です

### 見た目・使いやすさ・不具合の見直し（2026-10-21）

| 場所 | 変わったこと |
| --- | --- |
| パソコンのブラウザ | 横幅 900px 以上では、左にメニューと炎の投稿ボタン、真ん中にスマホと同じ幅の列。1240px 以上では右に「いまの空」（狼煙・リレー・ブロック高）。空の絵は幅に合わせて描き直す。「⋯」のメニューは真ん中に小さく出す |
| キーボード（パソコン） | `N` 新しい投稿、`J` / `K` 次・前の投稿、`O` / `Enter` 開く、`Ctrl + Enter`（Mac は `⌘ + Enter`）投稿、`Esc` 閉じる・戻る。マウスを乗せた行はうすく塗る |
| ホーム | 下へ読み進めると空が細い帯に縮み、先頭に戻ると広がる。夜は星がまたたく。フィードの並びの右端をぼかして、横に送れることを見せる |
| 読み込み中・何もないとき | 「読み込み中…」の文字の代わりに投稿の形をした影。何もないときは丘と狼煙の絵とひとこと（タイムライン・通知・DM） |
| 設定 | まとまりごとの丸いカードにし、各スイッチの下に 1 行の説明。よく触るもの（見た目・表示・音と演出・アカウント・ウォレット・ミュート）を上に |
| 投稿画面 | 文字数と「下書き保存済み」を、道具の列の上に出す（欠けて見えていた） |

直した不具合：

- 返信・Zap のあと更新すると、返信の数・Zap の金額が 2 倍に見えた
- 人をフォロー・フォロー解除すると、ホームが先頭から読み込み直しになった（リスト・ブックマークも同じ）
- ミュートした人のいいね・DM でも、通知の数が増えて音が鳴った。ほかのアプリで入れたミュート（NIP-51）が通知と DM で効かなかった
- 設定でリレーを外すと、DM 用など別の用途で使っていたリレーまで切れることがあった
- Web 版：開き直すたびに DM を全部復号し直していた／「共有…」が何もしないブラウザがあった／ほかの画面を開いて戻ると一覧が先頭に戻った
- 通知タブを一度引っぱって更新すると、その後もくるくるが勝手に出た
- のろしの広がりが、電波が弱いと読み込み中のまま止まった
- 時間切れになった Zap をすぐ押し直すと二重に払うおそれがあった（一度止めて確かめてもらう）、同じ通知で何度も前の画面へ飛んだ、投稿・Zap の画面が戻れないときに閉じなかった

### アカウントを作る・いくつも同時に使う（2026-10-21）

| 場所 | 変わったこと |
| --- | --- |
| ログイン・アカウントを追加 | **新しく作る**：名前を入れて「鍵を作る」→ 公開鍵（npub）と秘密鍵（nsec）が出る → nsec を控えたと答えると始められる。プロフィール（kind 0）・リレー一覧（kind 10002）・DM を受け取るリレー（kind 10050）をその場で出す。鍵は NDK が作る |
| 秘密鍵を入れる | `ncryptsec1…`（パスワードで暗号化した鍵、NIP-49）も入れられる |
| Web 版の秘密鍵 | 「このブラウザに保存する」を選ぶと、パスワードで暗号化して保存（NIP-49）。開き直したあと最初に署名・DM を読むときにパスワードを聞く（「あとで」もできる）。保存しなければ今までどおりそのタブだけ |
| 投稿画面 | 署名できるアカウントが 2 つ以上あれば、上のアイコンを押して **どのアカウントで投稿するか** を選べる（切り替えなくてよい） |
| 切り替え | パソコンは左のメニューの下にアカウントのアイコンが並び、押すとすぐ切り替わる。スマホは下のメニューの自分のアイコンを長押し（マイページの「アカウント」も同じ） |
| 設定 → アカウント | 「秘密鍵を控える」：アプリ内保存・秘密鍵のアカウントで、nsec をもう一度表示・コピーできる（Face ID・パスワードで確かめる） |
| プロフィールの編集 | アイコン・バナーを「写真を選ぶ」で上げられる（上げ先は設定の画像サーバー） |

あわせて直したもの：

- 記事・投稿・DM の中の `javascript:` などのリンクを開かない（`http(s)`・`lightning:`・`mailto:` だけ）
- ミュート：プロフィールの「ミュート」と投稿のメニューの「ミュート」が別々に動いていた。ほかのアプリで入れたミュート（NIP-51）も解除できる（一覧を書き換える前に確かめる）。ミュート中の人のプロフィールは投稿を隠し、「表示する」で見られる
- DM：送信中に本文が消えず二重に送りやすかった（すぐ消し、失敗したら戻す）／本文のリンク・メンションが押せなかった／ほかの画面を上に重ねているあいだも既読になっていた／相手の DM 用リレーにつながる前に送って失敗することがあった（送り終わるまでつなぐ・1 つ 10 秒まで待つ・日本語で知らせる）
- 画像の全画面：Esc で下の画面まで戻っていた／Web 版で「1/3」が変わらなかった。パソコンでは ← → と左右の矢印でめくれる
- プロフィールの「画像」タブのマス目が、パソコンの列からはみ出していた
- Web 版で空・けむりの色が出ないことがあった（SVG のグラデーションの id がページの中で重なっていた）
- 空が縮んでいるあいだに花火を上げて、見えないまま使い切っていた
- 反応した人の一覧に、返信へのいいねも入っていた
- 一覧のフォローボタンで、確かめずにフォローを外していた
- リレー一覧の編集が、一覧が届いたときに消えた／空の一覧を確かめずに公開できた（「元に戻す」も足した）
- 署名の前に失敗したとき「0 / 0 のリレーに届いた」と出ていた
- 払った請求書が、スクロールすると「払う」に戻った
- Zap の画面で、iPhone のキーボードがコメント欄を隠していた
- 開発用のテストリレーが、日本語フィードから戻ると切れた

---

## アイコン

`assets/icon/` にあります。SVG が原本で、PNG と ICO は SVG から書き出したものです。アプリのアイコン（`assets/icon.png`、1024px・透明なし）は `noroshi-square.svg`、起動画面（`assets/splash-icon.png`）は `noroshi.svg` から書き出しています。

| ファイル | 用途 |
|---|---|
| `noroshi.svg` | 原本（角丸） |
| `noroshi-small.svg` | 48px 以下向けの簡略版。奥の丘を省き、煙と炎を大きくしている |
| `noroshi-square.svg` | 角丸なしの全面版。iPhone のアイコンはこれ（角は OS が丸める） |
| `noroshi-maskable.svg` | PWA の maskable アイコン用。絵柄を 80% に縮めてセーフゾーンに収めている |
| `favicon.ico`、`favicon-16/32/48.png` | ファビコン（`noroshi-small.svg` から。Web 版は `assets/favicon.png` に 48px を使う） |
| `apple-touch-icon.png`、`icon-192/512.png`、`icon-maskable-192/512.png` | Web・PWA 用 |

主な色：夜空 `#2a1550` → `#5a2a9e`、手前の丘 `#1a0c33`、奥の丘 `#3b1d6e`、煙 `#f3ecff`、炎 `#ff8a3d` / `#ffd166`。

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

5. ターミナルで、このフォルダーに入って実行する
   ```sh
   git pull
   npm install
   npx expo prebuild --platform ios --clean
   npx expo run:ios --device --configuration Release
   ```
   - つないだ iPhone を選ぶ。初回は 10 分ほどかかります
   - `--configuration Release` を付けると、アプリの中にプログラムがまるごと入るので、**Mac がなくても外で使えます**（付けないと Mac で `npx expo start` を動かしている間しか開けない「開発用」になります）
   - `prebuild --clean` は、アプリ名・アイコン・入れた部品が変わったときに必要です。迷ったら毎回付けて大丈夫です
6. 初めて開くときに「信頼されていないデベロッパ」と出たら、iPhone の「設定 → 一般 → VPN とデバイス管理」→ 自分の Apple ID →「信頼」

**うまくいかないとき**

| 出たメッセージ | すること |
| --- | --- |
| Signing requires a development team / No profiles for … | `ios/Noroshi.xcworkspace` を Xcode で開き、左の「Noroshi」→「Signing & Capabilities」→ Team を「(Personal Team)」にして、もう一度 5 を実行 |
| …is not available / Failed to register bundle identifier | Bundle ID がほかの人と重なっています。`.env` に `IOS_BUNDLE_ID=com.自分の名前.noroshi` のように書いて、もう一度 5 を実行 |
| Personal development teams do not support the Push Notifications capability | `.env` の `EXPO_PUBLIC_NOTIFY_SERVER_URL` を空にして、もう一度 5 を実行（空のときは通知の権限を外してビルドします。通知は ntfy で受け取る） |
| 7 日たってアプリが開かなくなった | もう一度 5 を実行（上書きで入るので、ログインや設定はそのまま） |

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
npm run e2e
```

`npm run e2e` は**自動の確認**です。Web 版をテスト用のリレーにだけつなぐ設定で作り、ブラウザを自動で動かして、ログイン・投稿と削除・返信の数・フォローしたあとの一覧・Zap の花火・ミュート・のろしの広がり・共有・パソコン幅の操作を確かめます（2 分ほど）。公開リレーにはつなぎません。

- はじめてのときだけ、確認に使うブラウザを入れます：`npx playwright install chromium`
- 作り直さずに確かめるとき：`npm run e2e -- --no-build`。1 つだけ：`npm run e2e -- --no-build --only=ミュート`
- 通らなかったときは、最後の画面が `.e2e-out/` に残ります

## 3. EAS Build と TestFlight への配信

1. [Expo](https://expo.dev) のアカウントを作り、ログインする

   ```sh
   npx eas-cli@latest login
   ```

2. 【初回だけ】`app.json` の `ios.bundleIdentifier`（いまは仮の `com.example.satsosnostr`）を自分のものに変える（アプリ名は `Noroshi` に決定済み）
3. 【初回だけ】プロジェクトを EAS につなぐ（プッシュ通知に必要なプロジェクト ID が `app.json` に入ります）

   ```sh
   npx eas-cli@latest init
   ```

4. 本番用ビルドを作る（Apple Developer Program のアカウントを聞かれるので、案内に従う。プッシュ通知の鍵も EAS が作ってくれます）

   ```sh
   npx eas-cli@latest build --platform ios --profile production
   ```

5. TestFlight に送る

   ```sh
   npx eas-cli@latest submit --platform ios --latest
   ```

6. App Store Connect の TestFlight タブで処理が終わるのを待ち、iPhone の TestFlight アプリからインストールする

開発ビルドを実機に入れたいときは `--profile development` でビルドします。
`.env` の `EXPO_PUBLIC_…` はビルド時に埋め込まれます。EAS でビルドするときは、同じ値を EAS の環境変数（`npx eas-cli env:create`）にも登録してください。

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
| 通知 | アプリを閉じている間の通知（`server/`）はなし。開いている間の通知タブ・未読バッジは使える |
| キャッシュ | SQLite のキャッシュはなく、開くたびにリレーから読み直す |
| 触覚・Face ID | なし |

スマートフォンのブラウザで開き、「ホーム画面に追加」するとアプリのように全画面で開けます。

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
   `[ntfy] https://ntfy.sh/noroshi-xxxxxxxx に送ります` と出ます。この `noroshi-xxxxxxxx` が**トピック名**です（`data/ntfy-topic.txt` にも保存されます）
5. iPhone に ntfy アプリを入れ、「＋」→ トピック名を入力して購読する（サーバーは ntfy.sh のまま）。通知を許可する
6. 別の画面で `npm run test-ntfy` を実行し、「Noroshi の通知テスト」が届けば完了

- トピック名を知っている人は通知を読めます。人に教えないでください（DM の本文はもともと載りません）
- 届ける種類は `.env` の `NOTIFY_TYPES`（例 `reply,mention,zap,dm`）で選べます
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
- パソコンを再起動したあと、`npm run test-ntfy` で届くか確かめると安心です

### Expo Push で受け取る（Apple Developer Program に入ったとき）

```sh
cd server
npm install
cp .env.example .env   # API_KEY などを書く
npm start
```

- `http://<サーバー>:8787/health` が `{"ok":true}` を返せば動いています
- アプリ側の `.env` に `EXPO_PUBLIC_NOTIFY_SERVER_URL`（例 `https://notify.example.com`）と、サーバーと同じ `EXPO_PUBLIC_NOTIFY_API_KEY` を書いてビルドし直すと、ログイン時に端末が登録されます
- 通知の種類ごとのオン・オフは、アプリの「設定 → プッシュ通知」で変えるとサーバーにも反映されます
- iPhone から届くよう、インターネットに公開する場合は HTTPS（Caddy・Cloudflare Tunnel・Tailscale Funnel など）を前に置いてください
- ntfy と同時に使うこともできます

### 共通

- サーバーが持つのは公開鍵・端末トークン・見張るリレーだけです。秘密鍵は持たず、DM は暗号文のまま（本文を通知に載せない）
- 同じイベントは 1 回だけ通知します。起動する前に届いていたものは通知しません
- テスト：`npm test`（ルートで `npm install` 済みなら、開発用リレーを使った結合テストも走ります）

## 5. フォルダ構成

```
src/
  app/                画面（Expo Router。ファイル＝画面）
    (tabs)/           下部メニューの 4 画面（Feed / DM / Alerts / Me）
    thread/[id]       スレッド
    user/[pubkey]     ユーザー
    dm/[pubkey]       DM 会話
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
    login.tsx         ログイン
  components/         部品（Window, TabBar と炎の投稿ボタン, SkyHeader, EmojiPicker, Delivery, Button, Avatar など）
    icons/            線のアイコン
    note/             投稿の 1 行、本文、画像、長押しメニュー
    overlay/          下から出るメニュー、結果の表示（トースト）
  theme/              ライト／ダークの色トークンとフォント
  nostr/              NDK の初期化、のろしスタンプ（stamps/）、タイムライン、署名者、書き込み操作、DM、通知、Zap、ミュート、名簿（名前で探す）
  config/             リレー・フィード・通知サーバーの設定
  lib/                設定の保存、Keychain、効果音と触覚、表示用の整形
public/               Web 版の index.html のひな形と manifest（そのまま公開される）
vercel.json           Web 版を Vercel で公開するときの設定
server/               通知サーバー（Node.js + NDK。ntfy か Expo Push で届ける）
scripts/
  dev-relay.mjs       開発用のローカルリレー（サンプルデータ入り）
  e2e/run.mjs         自動の確認（npm run e2e）。Web 版をブラウザで動かして確かめる
  make-sounds.mjs     効果音（assets/sounds）を作り直す
  stamps/             のろしスタンプの絵（art.mjs）と PNG の書き出し（render.mjs）
  make-stamp-module.mjs  assets/stamps の PNG から src/nostr/stamps/data.ts を作る
```

## 6. 鍵と秘密の扱い（CLAUDE.md 4章）

- **リモート署名（推奨）**：秘密鍵はアプリに来ません。NIP-46 の接続情報（このアプリ用の使い捨て鍵）だけを Keychain に保存します
- **アプリ内保存**：nsec は Keychain に「生体認証が必要」な項目として保存し、Face ID で取り出します。既定では**アプリを開いたときに 1 回だけ**取り出してメモリに置き、10 分以上アプリを閉じていたら手放します（次に使うときにまた Face ID）。設定 → アカウントの「Face ID はアプリを開いたときに 1 回だけ」をオフにすると、署名のたびに確かめます（1 回の操作で何度も出ないよう、30 秒だけ使い回します）。ログアウトで消します
- **NWC 接続文字列**：Keychain にだけ保存します
- **新しく作る**：鍵は NDK（`NDKPrivateKeySigner.generate()`）で作り、画面に出して控えてもらいます。ログ・AsyncStorage には入れず、iPhone は Keychain（アプリ内保存と同じ）、Web 版は下のとおり
- **Web 版**：ブラウザ拡張（NIP-07）では秘密鍵はサイトに来ません。nsec は、「このブラウザに保存する」を選んだときだけ、パスワードで暗号化した形（NIP-49 ncryptsec、暗号化は NDK＝nostr-tools）で localStorage に置きます。選ばなければメモリにだけ置きます。NWC の接続文字列はメモリにだけ置き、保存しません（再読み込みで消えます）。ログインの記録（どのアカウントか・リモート署名の接続情報）と、復号した DM の本文（iPhone 版の SQLite と同じ扱い）はブラウザの localStorage に置き、ログアウトで DM を消します
- 署名・暗号化（NIP-44 / NIP-04 / NIP-59）はすべて NDK に任せ、自前で実装していません
- 復号した DM は端末内の SQLite にだけ保存し、ログアウトで消します
- 画像のアップロード（Blossom）の認可イベント（kind 24242）も NDK で署名します。ファイルの SHA-256 は @noble/hashes で計算します。アップロードした画像・動画は誰でも見られます（DM に添えたものも暗号化されません）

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
| expo-image-picker、expo-video（Expo の一部） | 写真・動画の選択、動画の再生 | MIT |
| [@noble/hashes](https://github.com/paulmillr/noble-hashes) | アップロードするファイルの SHA-256（Blossom の決まり） | MIT |
| [Reanimated](https://github.com/software-mansion/react-native-reanimated) | コマ送りの動き | MIT |
| [zustand](https://github.com/pmndrs/zustand) | 設定・状態の保存 | MIT |
| [M PLUS Rounded 1c](https://github.com/coz-m/MPLUS_FONTS) | 見出し・名前・数字の丸ゴシック | SIL OFL 1.1 |
| [ws](https://github.com/websockets/ws)、[nostr-tools](https://github.com/nbd-wtf/nostr-tools)（開発用リレー・テストのみ） | 開発用リレー | MIT / Unlicense |
| [Playwright](https://github.com/microsoft/playwright)（開発用のみ） | 自動の確認（`npm run e2e`）でブラウザを動かす | Apache-2.0 |

フォントは [@expo-google-fonts](https://github.com/expo/google-fonts) 経由で読み込んでいます。
アプリのアイコン、のろしスタンプ（`assets/stamps/`）、効果音、線のアイコン（Lucide / Feather の形を参考に手で描いたもの）は、このリポジトリで作ったものです。
