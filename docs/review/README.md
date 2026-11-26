<p align="center">
  <img src="assets/icon/icon-512.png" width="128" height="128" alt="Noroshi のアイコン">
</p>

# Noroshi（のろし）

> **English summary.** Noroshi is a Nostr client for iPhone, Android, the web and macOS, built with
> Expo + React Native + TypeScript on top of NDK. The interface is in Japanese and English.
>
> - Install the app: `INSTALL.md`
> - Bugs and ideas: open an issue (Japanese or English)
> - Security issues: report privately, see `SECURITY.md`
> - Code map: `ARCHITECTURE.md` (comments in the code are in Japanese)
> - License: MIT

Nostr のクライアントです。iPhone・Android・Web・Mac で、同じコードが動きます。
名前は「狼煙（のろし）」から。丘から丘へ合図を中継していく狼煙を、中央サーバーを持たずにリレーが投稿を運ぶ Nostr になぞらえています。

- アプリを入れる：[`INSTALL.md`](./INSTALL.md)
- 弱いところを見つけたとき：[`SECURITY.md`](./SECURITY.md)（公開の issue には書かないでください）
- コードの地図：[`ARCHITECTURE.md`](./ARCHITECTURE.md)

## できること

- **見る**：フォロー・日本語・English・グローバル・人気・ハッシュタグなどのタブ、スレッド、画像・動画、ライブ配信、Kemuri（ストーリー）、広場（アバターが歩いて投稿を話す）、記事（NIP-23）、nsite
- **書く**：投稿・返信・引用・連投、写真と動画（Blossom）、落書き、予約送信・送信の取り消し・下書き（NIP-37）、編集、投票、イベントの予定（NIP-52）
- **反応**：絵文字・スタンプ（NIP-30）、リポスト、Zap（NIP-57・NWC）
- **DM**：NIP-17（グループ・返信・リアクション・暗号化した写真と動画）
- **グループチャット**：Marmot（MLS）。White Noise など Marmot に対応したアプリの人と話せる
- **通知**：いいね・返信・Zap・DM・キーワード。アプリを閉じているあいだの通知は `server/`
- **安全**：知らない人の返信・通知をたたむ、DM のリクエスト、ミュート（NIP-51）、通報、プライバシーロック、アカウントを消す（NIP-62）
- **ログイン**：リモート署名（NIP-46）、Android の署名アプリ（NIP-55）、アプリ内保存（Face ID・Touch ID）、ブラウザ拡張（NIP-07）、読み取り専用、アカウントの作成（NIP-06）

## フォルダ

| 場所 | 中身 |
| --- | --- |
| `src/` | アプリ（画面は `src/app/`、Nostr の処理は `src/nostr/`） |
| `modules/` | アプリだけのネイティブの部品（Android の署名アプリ NIP-55） |
| `server/` | 通知サーバー（Node.js。リレーを見張ってプッシュ通知を送る） |
| `desktop/` | Mac アプリ（Electron） |
| `tests/`・`scripts/e2e/` | ユニットテストと自動の確認 |

## 動かし方

Node.js 22 以上が要ります。iPhone で動かすときは Xcode も。

```sh
npm install
cp .env.example .env
```

NDK Mobile は SQLite などのネイティブ機能を使うので、Expo Go では動きません。開発ビルドを使います。

```sh
npx expo run:ios       # iPhone のシミュレーター
npx expo run:android   # Android
npx expo start --web   # ブラウザ
```

公開のリレーに投稿しすぎないよう、手元のテスト用リレーがあります。アプリの設定 → リレーで「開発リレー」を選ぶと、ここにだけつなぎます。

```sh
npm run dev-relay -- --seed
```

通知サーバーは `server/` で別に動かします（`server/.env.example` を `server/.env` に写して設定）。

```sh
cd server && npm install && npm start
```

## チェック

```sh
npm run typecheck
npm run lint
npm run test:unit
npm run check:native
npm run e2e          # はじめてのとき：npx playwright install chromium
```

`npm run e2e` は Web 版をテスト用のリレーにだけつないで、ブラウザで操作を確かめます（公開のリレーにはつなぎません）。

## 不具合・提案

- 不具合や「こうしてほしい」は、このリポジトリの issue に書いてください（日本語でも英語でも大丈夫です）
- **セキュリティの問題は issue に書かず**、[`SECURITY.md`](./SECURITY.md) の方法で知らせてください
- このリポジトリは開発のリポジトリから写しているので、PR はそのままではマージできません。直してほしいところは issue で教えてもらえると助かります

## ライセンス

MIT License（[`LICENSE`](./LICENSE)）。使っているライブラリ・アイコン・書体のライセンスは [`THIRD_PARTY.md`](./THIRD_PARTY.md) にあります。
