# Sats-OS / nostr

自分専用の Nostr クライアント（iPhone アプリ）。見た目は個人サイト「Sats-OS」と同じスタイルにそろえます。
企画・仕様・作業ルールは [`CLAUDE.md`](./CLAUDE.md) にまとめてあります。

## いまの状態：フェーズ0（iPhone で開くことの確認）

1回目の実装が iPhone で開かなかったため、作り直しています（経緯は CLAUDE.md の10章）。
今回は **「まず iPhone で確実に開く土台」だけ** を作り、開くことを確認してから Nostr の機能を足していきます。

- 下部メニュー4つ（01 Feed・02 DM・03 Alerts・04 Me）と、メニューバー・ウィンドウの見た目
- Feed 画面に `boot.log`（いま動いているビルドの情報）を表示
- 画面の表示中にエラーが起きたら、真っ白にせず **エラーの内容を画面に出す**（スクリーンショットを送ってもらえば原因が分かります）
- Nostr にはまだ接続しません。Expo に最初から入っている部品だけで作っているので、Expo Go でも開けます

---

## 1. 準備（Mac）

1. **Xcode** を App Store から入れて一度起動し、追加コンポーネントのインストールを済ませる
2. **Node.js**（22 以上）を入れる
3. このリポジトリを取ってきて、パッケージを入れる

   ```sh
   git clone https://github.com/Itokichi0000/nostr-client.git
   cd nostr-client
   git checkout claude/modest-bohr-spf7j7   # main に取り込むまでは、このブランチを使う
   npm install
   ```

iPhone は **iOS 16.4 以上** が必要です。

> 1回目の実装のフォルダを使い回す場合は、古い `ios/` フォルダと `node_modules/` を消してから `npm install` してください
> （`rm -rf ios node_modules`）。古いネイティブの設定が残っていると、新しいコードでも同じ症状が出ることがあります。
> iPhone に入っている1回目のアプリも、いったん削除しておくと確実です。

## 2. iPhone で開く方法

### 方法A：Expo Go で確認する（いちばん簡単。ビルド不要）

フェーズ0は Expo Go で開けます。まずこれで「コードは iPhone で動く」ことを確かめます。

1. iPhone に App Store から **Expo Go** を入れる
2. Mac で開発サーバーを起動する

   ```sh
   npx expo start
   ```

3. Mac と iPhone を **同じ Wi-Fi** につなぎ、画面に出る QR コードを iPhone のカメラで読む → Expo Go で開く
4. 「ローカルネットワーク上のデバイスの検索」を聞かれたら **許可** する

Feed 画面に `boot.log` が出て、`runtime` が `Expo Go` になっていれば成功です。

> 「Project is incompatible with this version of Expo Go」と出る場合は、App Store で Expo Go を最新版に更新してください。このプロジェクトは Expo SDK 57 です（Expo Go の Settings → Supported SDK で確認できます）。

### 方法B：iPhone にアプリとして入れる（無料の Apple ID）

Mac がなくても単体で動く「Release ビルド」を、USB でつないだ iPhone に直接入れます。

1. **Xcode に Apple ID でサインイン**：Xcode → Settings → Accounts → 「+」→ Apple ID
2. **iPhone のデベロッパモードをオン**：iPhone を USB で Mac につないだあと、
   設定 → プライバシーとセキュリティ → **デベロッパモード** → オン → 再起動 → 「オンにする」
   （項目が見当たらないときは、一度 Xcode を開いた状態で iPhone をつなぎ直すと出てきます）
3. Mac でビルドしてインストールする（初回は 10 分ほどかかります）

   ```sh
   npm run ios:device
   ```

   中身は `npx expo run:ios --device --configuration Release` です。iPhone を選ぶ画面が出たら自分の iPhone を選びます。
   署名のチーム（Team）を聞かれたら、自分の名前の「Personal Team」を選びます。

4. **iPhone で開発元を信頼する**：初めて開くと「信頼されていないデベロッパ」と出るので、
   設定 → 一般 → **VPN とデバイス管理** → 「Apple Development: 〜」→ **信頼**
5. ホーム画面の **Sats nostr** を開く

`runtime` が `単体ビルド（Mac なしで動く）` になっていれば成功です。

無料の Apple ID の制約：

- **7日でアプリが開かなくなります**。開かなくなったら、もう一度 `npm run ios:device` を実行すれば直ります（データはそのまま）
- プッシュ通知（フェーズ3）と TestFlight は使えません。使うには Apple Developer Program（有料）への登録が必要です
- 「Bundle ID が使えない（not available）」と言われたら、`app.json` の `ios.bundleIdentifier` を自分だけの名前（例 `io.github.自分の名前.satsnostr`）に変えてもう一度実行します

### 開発中のビルド（Debug）について

`npx expo run:ios --device`（`--configuration Release` なし）で入れたアプリは **開発用** で、
Mac で `npx expo start` が動いているときしか中身を表示できません。
Mac から離れて開くと「Development servers」という Expo の画面が出ます（アプリが壊れたわけではありません）。
普段使い・動作確認は Release ビルド（方法B）で行ってください。

## 3. 開かないときのチェックリスト

| iPhone での症状 | 原因 | 直し方 |
| --- | --- | --- |
| 「信頼されていないデベロッパ」と出る | 開発元をまだ信頼していない | 設定 → 一般 → VPN とデバイス管理 → 信頼 |
| 「デベロッパモードが必要です」と出る | デベロッパモードがオフ | 設定 → プライバシーとセキュリティ → デベロッパモード |
| 「このAppは使用できなくなりました」／タップしても何も起きない | 無料 Apple ID の 7日の期限切れ | `npm run ios:device` でもう一度入れる |
| Expo の「Development servers」画面が出る | 開発用（Debug）ビルドを入れている | Mac で `npx expo start` を動かす、または方法B の Release ビルドで入れ直す |
| 「₿ Sats-OS / nostr — error」の画面が出る | アプリのコードのエラー | その画面のスクリーンショットを送ってください |
| 起動画面のまま止まる／一瞬で閉じる | ネイティブ側のエラー | Mac の Xcode → Window → Devices and Simulators → 自分の iPhone → **View Device Logs** で「Sats nostr」のログを探して送ってください |

報告するときは、**どの方法で入れたか（A／B／Debug）** と **何が表示されたか** を書いてもらえると、すぐに原因を絞れます。

## 4. Web 版（見た目の確認用）

```sh
npx expo start --web
```

ブラウザの開発者ツールでデバイス表示を **390×844** にすると、CLAUDE.md 付録A の見本と同じ大きさで見比べられます。

## 5. チェック

```sh
npm run typecheck   # 型エラー
npm run lint        # Lint
npm run doctor      # Expo のバージョンの組み合わせ
```

## 6. フォルダ構成

```
src/
  app/                画面（Expo Router。ファイル＝画面）
    _layout.tsx       全体の枠（フォント、メニューバー、エラー画面）
    (tabs)/           下部メニューの 4 画面（Feed / DM / Alerts / Me）
  components/         部品（MenuBar, PathBar, Window, TabBar, Txt, DashedLine, BootLog など）
  theme/              6 テーマの色トークンとフォント
assets/               アイコン・起動画面の画像
```

## 7. 使っているライブラリとライセンス

| 名前 | 用途 | ライセンス |
| --- | --- | --- |
| [Expo](https://github.com/expo/expo)（expo-router, expo-font, expo-splash-screen, expo-status-bar, expo-system-ui, expo-constants, expo-linking） | アプリの土台・画面遷移・フォント | MIT |
| [React Native](https://github.com/facebook/react-native)、react-native-screens、react-native-safe-area-context | アプリの土台 | MIT |
| [Jacquard 12](https://github.com/scfried/soft-type-jacquard) | 見出し・数字のフォント | SIL OFL 1.1 |
| [DotGothic16](https://github.com/fontworks-fonts/DotGothic16) | 本文のフォント | SIL OFL 1.1 |

フォントは [@expo-google-fonts](https://github.com/expo/google-fonts) 経由で読み込んでいます。アイコン（`assets/`）はこのリポジトリで作ったものです。
