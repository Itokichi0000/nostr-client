# Sats-OS / nostr

自分専用の Nostr クライアント（iPhone アプリ）。見た目は個人サイト「Sats-OS」と同じスタイルにそろえています。
企画・仕様・作業ルールは [`CLAUDE.md`](./CLAUDE.md) にまとめてあります。

いまの状態：**フェーズ1（読む）**。npub での読み取り専用ログイン、フォローのタイムライン、プロフィール、スレッド、画像、リレー設定、6 種類のテーマ、ブラウン管効果。

---

## 1. はじめての準備（Mac）

1. **Xcode** を App Store から入れて、一度起動しておく（追加コンポーネントのインストールを済ませる）
2. **Node.js**（22 以上）を入れる
3. このリポジトリを取ってきて、パッケージを入れる

   ```sh
   git clone https://github.com/Itokichi0000/nostr-client.git
   cd nostr-client
   npm install
   ```

4. 環境変数のひな形をコピーする

   ```sh
   cp .env.example .env
   ```

> `.npmrc` で `legacy-peer-deps=true` にしています。NDK Mobile が古い Expo のバージョンを前提にした
> 宣言をしているためで、実際には今の Expo（SDK 57）で動かしています（6章）。

## 2. 開発ビルドの起動方法

NDK Mobile は SQLite などのネイティブ機能を使うため、**Expo Go では動きません**。
「開発ビルド」（このアプリ専用の Expo Go のようなもの）を作って使います。

### シミュレーターで動かす

```sh
npx expo run:ios
```

初回は数分かかります。シミュレーターが立ち上がり、アプリが開きます。
2 回目からは `npx expo start` だけで、コードの変更がすぐ反映されます。

### 実機（iPhone）で動かす

iPhone を USB でつないで、

```sh
npx expo run:ios --device
```

または EAS で開発ビルドを作ってインストールします（3章の `development` プロファイル）。

### 開発用のテストリレー

公開リレーに投稿しすぎないよう、ローカルのテストリレーを用意しています。

```sh
npm run dev-relay -- --seed
```

`--seed` を付けると、付録A の見本と同じサンプル投稿が入ります。表示される npub でログインしてください。

- アプリの「Me → settings.cfg → リレー」で **開発リレー** を選び、アプリを再起動すると、このリレーにだけ接続します
- 実機から使うときは、`.env` の `EXPO_PUBLIC_DEV_RELAY_URL` を Mac の IP アドレス（例 `ws://192.168.1.10:7777`）にします
- リレーはメモリ上だけで動くので、止めるとデータは消えます

### Web 版（見た目の確認用）

```sh
npx expo start --web
```

ブラウザで開発者ツールのデバイス表示を **390×844** にすると、付録A の見本と同じ大きさで見比べられます。
Web 版にはキャッシュ（SQLite）がなく、ログイン情報は localStorage に入ります。普段使いは iPhone 版で。

## 3. EAS Build と TestFlight への配信

1. [Expo](https://expo.dev) のアカウントを作り、ログインする

   ```sh
   npx eas-cli@latest login
   ```

2. 【初回だけ】`app.json` の `ios.bundleIdentifier`（いまは仮の `com.example.satsosnostr`）を自分のものに変える
3. 【初回だけ】プロジェクトを EAS につなぐ

   ```sh
   npx eas-cli@latest init
   ```

4. 本番用ビルドを作る（Apple Developer Program のアカウントを聞かれるので、案内に従う）

   ```sh
   npx eas-cli@latest build --platform ios --profile production
   ```

5. TestFlight に送る

   ```sh
   npx eas-cli@latest submit --platform ios --latest
   ```

6. App Store Connect の TestFlight タブで処理が終わるのを待ち、iPhone の TestFlight アプリからインストールする

開発ビルドを実機に入れたいときは `--profile development` でビルドします。

## 4. 通知サーバーの起動方法

フェーズ3で `server/` フォルダに追加します（まだありません）。

## 5. フォルダ構成

```
src/
  app/            画面（Expo Router。ファイル＝画面）
    (tabs)/       下部メニューの 4 画面（Feed / DM / Alerts / Me）
    thread/[id]   スレッド
    user/[pubkey] ユーザー
    settings.tsx  設定
    login.tsx     ログイン
  components/     部品（MenuBar, PathBar, Window, TabBar, Button, CrtOverlay など）
  theme/          6 テーマの色トークンとフォント
  nostr/          NDK の初期化、タイムライン、反応の数え上げ、ログイン状態
  config/         リレーの初期値
  lib/            設定の保存、表示用の整形、本文の解析
scripts/
  dev-relay.mjs   開発用のローカルリレー
```

## 6. 技術メモ

- **Expo SDK 57**（React Native 0.86）。SDK 58 は作業時点で公開直後で、依存パッケージがそろっていなかったため見送り
- **NDK Mobile** は `@nostr-dev-kit/ndk-mobile` から `@nostr-dev-kit/mobile` に名前が変わっています。
  宣言上は Expo 53 向けのため、`package.json` の `overrides` で expo-sqlite などを SDK 57 のものにそろえています
- フックは NDK Mobile が中身をそのまま再出力している `@nostr-dev-kit/react` から読み込んでいます（Web 版で SQLite を読み込まないため）。
  SQLite キャッシュと Keychain へのログイン保存は NDK Mobile のものを使います
- 色は `src/theme/themes.ts` にまとめ、NativeWind の CSS 変数（`vars()`）でテーマを切り替えています

## 7. 使っているライブラリとライセンス

| 名前 | 用途 | ライセンス |
| --- | --- | --- |
| [Expo](https://github.com/expo/expo)（expo-router, expo-image, expo-sqlite, expo-secure-store, expo-font ほか） | アプリの土台 | MIT |
| [React Native](https://github.com/facebook/react-native) | アプリの土台 | MIT |
| [NDK / NDK Mobile](https://github.com/nostr-dev-kit/ndk)（@nostr-dev-kit/ndk, mobile, react, wallet, sync） | Nostr の処理 | MIT |
| [cashu-ts](https://github.com/cashubtc/cashu-ts) | NDK のウォレット機能が必要とする | MIT |
| [NativeWind](https://github.com/nativewind/nativewind) | スタイル（Tailwind） | MIT |
| [FlashList](https://github.com/Shopify/flash-list) | タイムラインの描画 | MIT |
| [react-native-svg](https://github.com/software-mansion/react-native-svg) | bitty のドット絵、走査線 | MIT |
| [Reanimated](https://github.com/software-mansion/react-native-reanimated) | コマ送りの動き | MIT |
| [zustand](https://github.com/pmndrs/zustand) | 設定・状態の保存 | MIT |
| [Jacquard 12](https://github.com/scfried/soft-type-jacquard) | 見出し・数字のフォント | SIL OFL 1.1 |
| [DotGothic16](https://github.com/fontworks-fonts/DotGothic16) | 本文のフォント | SIL OFL 1.1 |
| [ws](https://github.com/websockets/ws)、[nostr-tools](https://github.com/nbd-wtf/nostr-tools)（開発用リレーのみ） | 開発用リレー | MIT / Unlicense |

フォントは [@expo-google-fonts](https://github.com/expo/google-fonts) 経由で読み込んでいます。
