# 素材とライブラリのライセンス（Third-party notices）

> Noroshi itself is released under the MIT License (`LICENSE`). This file lists the third-party libraries, icons and fonts
> it uses, with their licenses. Each library's full license text is included in its package under `node_modules/`.

Noroshi 自体のライセンスは MIT（`LICENSE`）です。使っているライブラリ・素材とそのライセンスは次のとおりです。
各ライブラリのライセンスの全文は、`npm install` で入る `node_modules/` のそれぞれのパッケージにあります。

## ライブラリ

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
| expo-updates（Expo の一部） | ビルドし直さずに TestFlight の版へ直しを届ける（EAS Update） | MIT |
| expo-file-system（Expo の一部。Expo に最初から入っている） | DM の写真・動画を選んだファイルから読む・復号したものを端末のキャッシュに置く | MIT |
| [Reanimated](https://github.com/software-mansion/react-native-reanimated) | コマ送りの動き | MIT |
| [zustand](https://github.com/pmndrs/zustand) | 設定・状態の保存 | MIT |
| [marmot-ts](https://github.com/marmot-protocol/marmot-ts)（@internet-privacy/marmot-ts。MLS の実装 ts-mls を同梱） | Marmot のグループ（MLS を Nostr の上で使う、端から端まで暗号化したグループチャット）のプロトコルと暗号。使う人だけが、使うときに読み込む | MIT |
| [applesauce](https://github.com/hzrd149/applesauce)（applesauce-core・applesauce-common） | marmot-ts が使う Nostr の部品（型・ギフトラップ） | MIT |
| [hpke-js](https://github.com/dajiaji/hpke-js)（@hpke/core・@hpke/common・@hpke/dhkem-x25519） | MLS が使う HPKE（RFC 9180）。iPhone・Android では、WebCrypto を使わない組み合わせ（noble）でつなぐ | MIT |
| [react-native-url-polyfill](https://github.com/charpeni/react-native-url-polyfill) | iPhone・Android で、Marmot を使うときだけ WHATWG どおりの URL に替える（React Native の URL は wss:// のホスト名を読めない） | MIT |
| [@ungap/structured-clone](https://github.com/ungap/structured-clone) | iPhone・Android で、Marmot を使うときだけ structuredClone を足す | ISC |
| [moq](https://github.com/moq-dev/moq)（@moq/lite 0.1.7・@moq/publish 0.2.3・@moq/watch 0.2.3・@moq/hang 0.2.0。Nostr Nests と同じ版） | 音声ルームの声を MoQ（Media over QUIC）で運ぶ（Web 版・Mac アプリだけ。部屋に入るときに読み込む）。WebCodecs のないブラウザのための libav.js（wasm）の道は使わない | MIT または Apache-2.0 |
| [M PLUS Rounded 1c](https://github.com/coz-m/MPLUS_FONTS) | 見出し・名前・数字の丸ゴシック。文字スタンプの絵も Black（900）で描いた | SIL OFL 1.1 |
| [ws](https://github.com/websockets/ws)、[nostr-tools](https://github.com/nbd-wtf/nostr-tools)（開発用リレー・テストのみ） | 開発用リレー | MIT / Unlicense |
| [Playwright](https://github.com/microsoft/playwright)（開発用のみ） | 自動の確認（`npm run e2e`）でブラウザを動かす | Apache-2.0 |
| [Electron](https://github.com/electron/electron)（`desktop/`） | Mac アプリの入れ物（Web 版を包む。鍵の保存は safeStorage でキーチェーンを使う） | MIT |
| [electron-builder](https://github.com/electron-userland/electron-builder)（`desktop/`、作るときだけ） | `Noroshi.app` と `.dmg` を作る | MIT |
| [Tor](https://www.torproject.org/)（tor expert bundle。`desktop/fetch-tor.mjs` が取ってきて Mac アプリに同梱。リポジトリには入れない） | Mac アプリの通信を Tor に通す（設定でオンにしたときだけ。10-120 章） | BSD-3-Clause（同梱の libevent・OpenSSL などのライセンスは、アプリの中の `LICENSE-tor.txt`） |
| [@bacons/apple-targets](https://github.com/EvanBacon/expo-apple-targets)（作るときだけ） | Apple Watch のアプリと文字盤のコンプリケーションを、prebuild のときに Xcode のターゲットとして作る（10-124 章・`docs/watch-app.md`） | MIT |

## アイコン・書体

| 素材 | 使いみち | ライセンス |
| --- | --- | --- |
| [pixelarticons](https://github.com/halfmage/pixelarticons) | 画面のアイコン（SVG のパスを同梱） | MIT |
| [Feather](https://github.com/feathericons/feather)（settings の歯車だけ） | 設定の歯車のアイコン（`src/components/icons/data.ts`） | MIT |
| [M PLUS Rounded 1c](https://github.com/coz-m/MPLUS_FONTS) | 見出し・名前・数字。文字スタンプの絵 | SIL OFL 1.1 |

アプリのアイコン、のろしスタンプ・文字スタンプ（`assets/stamps/`）、効果音（`scripts/make-sounds.mjs` が数式から作る合成音）、
のろしくん・広場のドット絵などは、このリポジトリで作ったもので、MIT で公開します。

### 同梱しているアイコンの著作権表示

pixelarticons と Feather は、SVG のパスをこのリポジトリに同梱しています。どちらも MIT License で、上の `LICENSE` と同じ条文です。

- pixelarticons — Copyright (c) 2019 Gerrit Halfmann
- Feather — Copyright (c) 2013-2023 Cole Bemis
