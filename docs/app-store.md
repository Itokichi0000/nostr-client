# App Store の審査に出す（2026-12-10）

TestFlight の外部テスト（ベータ審査）は通っています。ここでは、App Store に**公開する**ための準備をまとめます。
ほとんどは App Store Connect（ブラウザ）での作業で、ビルドし直しは要りません（TestFlight に届いているビルドを、そのまま審査に出します）。
【決める】と書いたところは、本人が決めることです。

## 0. 出す前のチェックリスト

| | やること | どこで |
| --- | --- | --- |
| 1 | 出すビルドを決める（Tor を入れたビルドは、実機で Tor をオン・オフして落ちないかを見てから） | TestFlight |
| 2 | 暗号の輸出の申告（下の 4。2026-12-16 に決めた：申告する・フランスは外す）。フランスの配信をオフにし、ビルドごとの質問に答える | App Store Connect |
| 3 | 【決める】版の番号。いまは `0.2.0`（2026-12-11 に Zapstore に合わせて上げた）。App Store では `1.0.0` から始めるのがふつう（`app.json` の `version`。変えると新しいビルドになる） | `app.json` |
| 4 | プライバシーポリシーと利用規約の URL が開けるか（`https://<Vercel の URL>/privacy.html`・`/terms.html`） | ブラウザ |
| 5 | スクリーンショット（下の 2） | App Store Connect |
| 6 | 説明文・キーワードなど（下の 1）、年齢制限（下の 3）、App のプライバシー（下の 5） | App Store Connect |
| 7 | 審査メモ（下の 6） | App Store Connect |
| 8 | 「価格および配信状況」：無料。配信する国・地域（下の 4 でフランスを外すかどうか） | App Store Connect |

App Store Connect の画面：「アプリ」→ Noroshi →左の「iOS App」の「＋」で「1.0.0」（版の番号）を作る →そのページに説明文・スクリーンショット・ビルドを入れる。

## 1. App Store に載せる文

### 名前・サブタイトル・カテゴリ

| 欄 | 日本語 | English |
| --- | --- | --- |
| 名前（30 文字まで） | Noroshi | Noroshi |
| サブタイトル（30 文字まで） | 分散型 SNS・Nostr のクライアント | A friendly client for Nostr |
| プライマリカテゴリ | ソーシャルネットワーキング | Social Networking |
| セカンダリカテゴリ | なし（または「ライフスタイル」） | |
| 著作権 | 2026 <名前またはハンドル> | |
| サポート URL | `https://<Vercel の URL>/terms.html`（リポジトリを公開したら、GitHub の Issues でもよい） | |
| マーケティング URL（任意） | 使い方のサイト（nsite）か、リポジトリ | |
| プライバシーポリシー URL | `https://<Vercel の URL>/privacy.html` | |

名前「Noroshi」が使われていて登録できないときは「Noroshi - Nostr」など（ホーム画面の名前は Noroshi のまま）。

### プロモーション用テキスト（170 文字まで。審査なしで、いつでも書き換えられる）

```text
だれのものでもない SNS「Nostr」を、やさしい見た目で。投稿・スタンプ・暗号化した DM・Kemuri（ストーリー）・広場。アカウントはアプリの中ですぐ作れます。
```

```text
Nostr, the social network nobody owns, in a friendly app. Posts, sticker reactions, encrypted DMs, Kemuri stories and a walk-around Plaza. Create an account in seconds.
```

### キーワード（100 文字まで。カンマで区切り、空白は入れない）

```text
nostr,分散型,SNS,ノストル,ビットコイン,zap,DM,暗号化,ストーリー,のろし,tor
```

```text
nostr,decentralized,social,bitcoin,lightning,zap,encrypted,dm,relay,stories,tor,open,protocol
```

ほかのアプリ・サービスの名前（Twitter・X・Damus など）は入れない（審査で断られる）。日本語の文字は 1 文字を 3 バイトと数えられることがあるので、日本語のほうは 100 バイトに収めてある。

### 説明（4000 文字まで）

```text
Noroshi（のろし）は、分散型の SNS「Nostr」を読み書きするアプリです。
Nostr には、運営する会社も中央のサーバーもありません。投稿は世界中の「リレー」が丘から丘へ狼煙のように運び、あなたのアカウントはあなたの鍵だけのものです。

■ はじめるのはかんたん
・アカウントはアプリの中ですぐに作れます。メールアドレスも電話番号も要りません
・Nostr のアカウントをお持ちの方は、秘密鍵（Face ID で守って保存）や、リモート署名のアプリでログインできます
・いくつものアカウントを切り替えて使えます

■ 読む・書く
・フォローの人のタイムライン、日本語の投稿、おすすめ、ハイライト
・投稿・返信・リポスト・引用、写真と動画、投票、予約投稿、送信の取り消し
・いろいろなスタンプでリアクション
・Kemuri（24 時間で消えるストーリー）。ステッカー・文字・手描き・動画、公開するかどうかも選べます
・落書きで返信。描いていく様子もいっしょに見られます
・広場：アバターが歩きまわり、近づいて話しかけられるタイムライン

■ DM とグループ
・暗号化した DM（NIP-17）。写真・動画・リアクション・返信
・グループ DM と、MLS で暗号化したグループチャット

■ 安心して使うために
・ミュート（ブロック）、通報、言葉のミュート、閲覧注意の投稿を隠す
・知らない人からの返信・DM をたたむ、通報の多い人を隠す
・Face ID でアプリと DM をロック
・Tor を通して、リレーに IP アドレスを伝えずに使う（オプション）

■ そのほか
・Zap：Lightning のウォレットをつなぐと、相手に少額のビットコインを直接贈れます（任意。アプリが受け取ることはありません）
・英語の画面にも対応、投稿の翻訳
・見た目（明るさ・色・投稿の並べ方）を選べます

Noroshi はオープンソース（MIT ライセンス）です。開発者はあなたのデータを集めません。投稿は、あなたが選んだリレーに送られます。
```

```text
Noroshi is an app for Nostr, an open and decentralized social network.
Nostr has no company and no central server. Posts are carried by "relays" around the world, like smoke signals from hill to hill, and your account belongs to your own key.

EASY TO START
- Create an account inside the app in seconds. No email or phone number needed.
- Already on Nostr? Log in with your private key (saved behind Face ID) or with a remote signer app.
- Switch between several accounts.

READ AND WRITE
- Timelines: people you follow, by language, For You and Highlights.
- Posts, replies, reposts and quotes, photos and videos, polls, scheduled posts and undo send.
- React with sticker packs.
- Kemuri: stories that disappear after 24 hours, with stickers, text, drawing and video. You choose who can see them.
- Reply with a doodle, and let others watch it being drawn.
- Plaza: a timeline where avatars walk around and you can walk up and talk to them.

DMS AND GROUPS
- End-to-end encrypted direct messages (NIP-17) with photos, videos, reactions and replies.
- Group DMs, and group chats encrypted with MLS.

STAY SAFE
- Mute (block), report, keyword filters, and sensitive posts hidden behind a warning.
- Collapse replies and DMs from strangers, and hide accounts reported by people you follow.
- Lock the app and your DMs with Face ID.
- Optional Tor mode, so relays never see your IP address.

ALSO
- Zaps: connect a Lightning wallet to send a small Bitcoin gift directly to another person. Optional; the app never receives any money.
- English and Japanese interface, and translation of posts.
- Choose your look: light or dark, accent color and post layout.

Noroshi is open source (MIT license). The developer does not collect your data. Your posts go to the relays you choose.
```

### この版の新しいところ（「このバージョンの最新情報」。最初の版では出ないことがある）

```text
App Store での最初の版です。
```

## 2. スクリーンショット

- `ios.supportsTablet` は `false` なので、iPad のスクリーンショットは要りません
- iPhone は **6.9 インチ（1320 × 2868 か 1290 × 2796）** を 1 組（3〜10 枚）入れれば、ほかの大きさはそこから使われます
- 撮る画面の案（この順）：ホームのタイムライン ／ 投稿画面 ／ DM の会話 ／ Kemuri を見る画面 ／ 広場 ／ プロフィール（名刺） ／ 設定の安全（スパム対策）
- 撮り方：iPhone 16 Pro Max・17 Pro Max のシミュレーターか実機で撮る（画面の撮影はそのまま 1320 × 2868 になる）。テスト用リレー（`npm run dev-relay -- --seed`）の作りものの人・投稿で撮ると、ほかの人の名前・写真が写らない
- 本物の人の投稿・アイコンが写るときは、その人の許しをもらうか、ぼかす。ほかのアプリ・会社の名前やロゴが写らないようにする

## 3. 年齢制限

人が書いたもの（投稿・DM）を、制限なく見られて、やりとりできるアプリです。2025 年からの新しい質問で答えます。

| 質問 | 答え |
| --- | --- |
| ユーザー生成コンテンツ | はい |
| メッセージとチャット | はい |
| 広告 | いいえ |
| 制限のない Web アクセス | いいえ（リンクはアプリの外のブラウザで開く。nsite も iPhone ではブラウザで開く） |
| ギャンブル・擬似ギャンブル・コンテスト | なし（サイコロ・じゃんけんの遊び機能はお金と関係がなく、初めはオフ） |
| 性的・暴力的な内容など（アプリが用意したもの） | なし |
| 医療・健康 | なし |

人が書いたものに大人向けのものが混ざりうるので、**18+**（前の 17+ にあたる）になると考えておく。【決める】答えたあとに出る年齢で出す。

## 4. 暗号の輸出の申告（2026-12-16 に決めた）

決めたこと（本人）：**申告する・フランスは外す**。`app.json` は `ios.config.usesNonExemptEncryption: true`（Info.plist の `ITSAppUsesNonExemptEncryption = YES`）。

わけ：Noroshi は OS の外で暗号を使っている。どれも標準の方式。

- Tor（tor 0.4.9.17 と、static でリンクした OpenSSL 3.6.5）
- DM・グループチャット・保存の暗号（AES-GCM、XChaCha20-Poly1305、scrypt、HKDF、X25519・Ed25519、HPKE、MLS、secp256k1。JavaScript のライブラリ）

App Store Connect での答え方：

1. 「価格および配信状況」で**フランスの配信をオフ**にする（フランスに出すときだけ、フランスの暗号の申告書が要る）
2. ビルドごとの質問に「暗号を使う → 独自の暗号ではない → OS の外の標準の暗号を使う」と答える。標準の方式なので、米国の書類（CCATS）は出さない
3. `true` にしたので、TestFlight に届いたビルドは、この質問に答えるまで配られない（内部テストの自動の配信も止まる）。毎回の手間をなくすには、書類を出して `ITSEncryptionExportComplianceCode` をもらい、`ios.infoPlist` に入れる

年ごとの報告（self-classification report）：米国が 2021 年に、ふつうの mass market の品目には要らなくした（Apple の案内には、まだ要るかもしれないと書いてある）。

確かでないこと：Tor の CGO（Counter Galois Onion）は論文から作られた方式で、IETF などの規格ではない。中身は AES などの標準の部品なので標準の方式として答えているが、法律の判断ではない。

参考：ほかの Nostr クライアント（Damus・Nos・Nostur・Clave）と Tor のアプリ Orbot は、どれも `false` にしている（2026-12-16 に GitHub で確かめた）。

フランスでも出すときは、フランスの暗号の申告書（ANSSI）を出して App Store Connect に上げ、もらった番号を `ITSEncryptionExportComplianceCode` に入れる。

参考：[輸出コンプライアンスの概要](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance)、[暗号の書類](https://developer.apple.com/help/app-store-connect/reference/export-compliance-documentation-for-encryption/)

## 5. App のプライバシー（App Store Connect →「App のプライバシー」）

- 開発者のサーバーには、何も送りません。投稿はリレーへ、写真は利用者が選んだ置き場（Blossom）へ送ります。これらは「開発者が集める」ものにあたらない考えで、「**データを収集していない**」と答える
- 気にするところ：アプリの更新（expo-updates）は、起動のたびに Expo に問い合わせ、IP アドレスと端末ごとの番号を送ります（プライバシーポリシーの 3 に書いてある）。Expo の案内（App Store のプライバシーの質問）を見て、「収集していない」でよいかを最後に確かめる【決める】
- 翻訳サーバー・Tor・Zap の LNURL なども、利用者が選んで使うもので、開発者は受け取らない
- プライバシーマニフェスト（`app.json` の `ios.privacyManifests`）は入っている。`NSPrivacyTracking` は `false`

## 6. 審査メモ（「App Review に関する情報」→「メモ」。英語）

「サインインが必要です」はオフ（アカウントはアプリの中で作れる）。連絡先（名前・電話・メール）は Apple の審査の人だけが見る。
審査の人は英語の端末で見ることが多いので、英語の画面のボタン名で書いています（日本語の端末では日本語で出ます）。`<…>` を書き換えて貼ります。

```text
Noroshi is a client app for Nostr, an open, decentralized social protocol. The interface follows the device language (English or Japanese). No demo account is needed: an account is created on the device in a few seconds.

HOW TO GET IN
1. The first launch shows a short tutorial. Tap "Skip".
2. On the card "Before you start", tap "Agree and start". Every user must accept the Terms of Service before using the app. The Terms state that there is no tolerance for objectionable content or abusive users. Links to the Terms and the Privacy Policy are on this card.
3. Tap "New here? Create an account" -> "Create keys" -> tick "I saved my nsec somewhere safe" -> "Start with this account".
4. On the Home tab, tap the "English" or "Global" tab at the top to see public posts.

USER-GENERATED CONTENT (Guideline 1.2)
- Terms (EULA): accepted before first use (step 2). Also in the Menu tab -> Settings -> About -> Terms of service.
- Report: tap "..." on any post -> "Report..." and choose a reason. The reported post is hidden immediately. On a profile: "..." -> "Report...".
- Block: tap "..." on a post -> "Mute (name)" -> "Forever" (Mute works as Block: the user's posts, replies, DMs and notifications are hidden immediately). On a profile: "..." -> "Mute".
- Filtering: posts marked as sensitive stay hidden behind a warning until tapped. Keyword filters: Settings -> Mute. Replies and DMs from strangers, and accounts reported by people the user follows, are collapsed or hidden by default: Settings -> Safety (anti-spam).
- Developer contact: shown at the bottom of the Terms and the Privacy Policy, in the app and at https://<Vercel URL>/privacy.html. Reports sent there are reviewed within 24 hours.

ACCOUNT DELETION (Guideline 5.1.1(v))
Menu -> Settings -> Account -> "Delete account...". This clears the public profile, sends a deletion request (NIP-62) to the relays, and removes all data from the device.

PAYMENTS (Guidelines 3.1.1 and 3.2.1(vi))
The app has no purchases, subscriptions, ads or paid content. A "Zap" is an optional, person-to-person gift in Bitcoin (Lightning) that one user can send to another user. It is paid from the user's own external Lightning wallet (connected in Settings -> Wallet (NWC), or by opening the invoice in the user's own wallet app). 100% goes to the receiving user. The developer never holds, receives or takes a fee from any funds, and a Zap does not unlock any content, feature or service in the app.

TOR (optional, off by default)
Settings -> Relays -> Advanced -> Tor. When turned on, the app asks the user to reopen it, and then routes its network traffic through the Tor network (bundled open-source Tor) so relays do not see the user's IP address. It does not change what the app shows.

DATA
The developer collects no data, and the app does not send data to any server run by the developer. Posts are sent to public Nostr relays chosen by the user. Private keys stay on the device in the iOS Keychain, protected by Face ID. The camera and microphone purpose strings exist only because bundled libraries contain those APIs; the app never uses the camera or the microphone. NFC is used only when the user taps "Write NFC card" or "Read their card" to exchange profiles. The app checks for updates of its JavaScript through Expo (EAS Update); updates do not change the purpose of the app.
```

貼る前に、英語の画面で上のボタン名がそのまま出ているかを、自分の iPhone（言語を英語にして）で一度通して確かめる。

## 7. 断られやすいところと、言われたときの直し方

| ガイドライン | 言われそうなこと | 直し方 |
| --- | --- | --- |
| 3.1.1（アプリ内課金） | 投稿への Zap は「デジタルコンテンツへの投げ銭」なので、アプリ内課金を使え（2023 年に Damus が言われた） | 本人の決定（2026-12-10）でそのまま出す。言われたら、iPhone 版だけ投稿の ⚡ を隠し、プロフィール（人）への Zap だけ残す |
| 1.2（人が書いたもの） | 通報が開発者に届かない・ブロックがない | 通報は NIP-56 でリレーに出て、その場で隠れる。ミュート＝ブロックであることをメモに書いた。それでも言われたら、通報を開発者の連絡先にも送る形を考える |
| 5.1.1（権限の説明） | カメラ・マイクの説明文が「使いません」 | 説明文を消せる部品の設定を探すか、使う場面を書いた文にする |
| 4.2（最低限の機能） | まず言われない | |
| 2.1（動かない） | 審査の人の端末で、公開リレーにつながらない・アカウントが作れない | 審査の人が見るときに、公開リレー（relay.damus.io など）が生きているかを確かめておく |
| 5.1.1(v)（アカウントの削除） | 消しても投稿が残る | Nostr ではリレーの投稿を消せないことと、削除の依頼（NIP-62）を送っていることを説明する |

## 8. 出したあと

- 審査は 1〜2 日ほど。断られたら、App Store Connect の「App Review」のメッセージに返事をする（直さずに説明だけで通ることもある）
- 通ったら「手動でリリース」か「自動でリリース」かを選べる（版のページの「バージョンのリリース」）
- EAS Update（JavaScript の直し）は、App Store の版にも届く（目的が変わる大きな変更は、新しいビルドで審査に出す）
