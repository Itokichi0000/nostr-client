<p align="center">
  <img src="assets/icon/icon-512.png" width="128" height="128" alt="Noroshi のアイコン">
</p>

# Noroshi（のろし）

> **English summary.** Noroshi is a Nostr client for iPhone, Android, the web and macOS, built with
> Expo + React Native + TypeScript on top of NDK. The interface is in Japanese and English.
>
> - Install: iPhone via [TestFlight](https://testflight.apple.com/join/kmc6jt4E), Android via [Zapstore](https://zapstore.dev/apps/com.matthew.noroshi) — see [`INSTALL.md`](./INSTALL.md)
> - Bugs and ideas: open an issue (Japanese or English). Security issues: report privately, see [`SECURITY.md`](./docs/review/SECURITY.md)
> - Code map: [`docs/review/ARCHITECTURE.md`](./docs/review/ARCHITECTURE.md) (comments in the code are in Japanese)
> - License: MIT

Nostr のクライアントです。iPhone・Android・Web・Mac で、同じコードが動きます。見た目は Misskey のような一般的な SNS の形を土台に、押せるのろしスタンプや Kemuri（ストーリー）、広場などの個性を足しています。

名前は「狼煙（のろし）」から。丘から丘へ合図を中継していく狼煙を、中央サーバーを持たずにリレーが投稿を運ぶ Nostr になぞらえています。

## 入れる

- **iPhone**：TestFlight の公開リンク <https://testflight.apple.com/join/kmc6jt4E>
- **Android**：Zapstore <https://zapstore.dev/apps/com.matthew.noroshi>（Google のライブラリなし）
- くわしくは [`INSTALL.md`](./INSTALL.md)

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
- **ログイン**：リモート署名（NIP-46）・Android の署名アプリ（NIP-55、Amber など）・アプリ内保存（Face ID・Touch ID）・ブラウザ拡張・読み取り専用、アカウントの作成（12 語の言葉 NIP-06 でも控えられる）と切り替え
- **リスト**：人のリスト（kind 30000）・非公開のブックマーク・バッジ（kind 10008）・Blossom サーバーと検索のリレーの一覧を、ほかのクライアントとそろえる
- **言葉**：日本語と英語の画面（端末に合わせる・設定とログイン画面で切り替え）、自分と違う言葉の投稿の下の「翻訳する」と自動で訳す（端末の中で訳せるとき）、リレーのおすすめの組（日本向け・世界向けなど）
- **見た目**：投稿の並べ方（区切り線のリスト・もちもちのカード）と投稿のボタン、明るさ・メインの色を選べる（ネオブルータルの着せ替えは 2026-11-20 に消した）
- **Tor**：リレーへの接続を Tor に通せる（iPhone・Android・Mac アプリ）
- **どこでも**：iPhone・Android・Web（Vercel）・Mac アプリ（Electron）が同じコード

いつ・なぜ足したか、直したかは [HISTORY.md](./HISTORY.md) にあります。

## 動かし方（開発）

Node.js 22 以上が要ります。iPhone で動かすときは Xcode も。

```sh
npm install
cp .env.example .env
npx expo run:ios       # iPhone のシミュレーター
npx expo run:android   # Android
npx expo start --web   # ブラウザ
```

NDK Mobile は SQLite などのネイティブ機能を使うので、Expo Go では動きません（開発ビルドを使います）。
公開のリレーに投稿しすぎないよう、手元のテスト用リレー（`npm run dev-relay -- --seed`）があります。

確かめ：

```sh
npm run typecheck && npm run lint && npm run test:unit && npm run check:native
npm run e2e          # はじめてのとき：npx playwright install chromium
```

## 文書

| 文書 | 中身 |
| --- | --- |
| [`docs/development.md`](./docs/development.md) | 開発ビルド・TestFlight・Web・Mac アプリ・Android・通知サーバー・フォルダ構成・鍵の扱い・ライブラリ（前の README の 1〜8 章） |
| [`docs/review/ARCHITECTURE.md`](./docs/review/ARCHITECTURE.md) | コードの地図 |
| [`docs/zapstore.md`](./docs/zapstore.md) | Zapstore に Android 版を出す手順 |
| [`docs/app-store.md`](./docs/app-store.md) | App Store の審査の準備 |
| [`docs/custom-events.md`](./docs/custom-events.md) | Noroshi 独自のイベント・タグ |
| [`HISTORY.md`](./HISTORY.md) | 変更の記録 |
| [`CLAUDE.md`](./CLAUDE.md)・[`AGENTS.md`](./AGENTS.md) | 仕様・経緯・作業の決まり（AI エージェント向け。とても大きい） |

## 不具合・提案

- 不具合や「こうしてほしい」は issue に書いてください（日本語でも英語でも大丈夫です）
- **セキュリティの問題は issue に書かず**、[`docs/review/SECURITY.md`](./docs/review/SECURITY.md) の方法で知らせてください

## ライセンス

MIT License（[`LICENSE`](./LICENSE)）。使っているライブラリ・アイコン・書体のライセンスは [`docs/review/THIRD_PARTY.md`](./docs/review/THIRD_PARTY.md) にあります。
