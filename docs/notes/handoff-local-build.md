# 引き継ぎ：Tor の部品の入ったビルドを、Mac の上で通す（2026-12-11）

クラウドの作業者（Linux・Xcode なし）から、本人の Mac の Claude Code への引き継ぎ。
この文書だけで始められるように書いてある。くわしい決まりは CLAUDE.md の 10-120・10-121 章と `docs/notes/tor-native.md`。

## いまの状態

- **2026-12-11 追記**：落ちたわけは `NoroshiTorBoot.m` の `configuration.proxyConfigurations`（Swift からしか使えない）。`NoroshiTorProxyConfig.swift` に移して、Mac で実機向け・シミュレーター向けの組み立てが通った（CLAUDE.md 10-121 章）。下の 1〜3 は済み。残りは 4（実機で「Tor でつながっています」になるか）
- main は `6c38b81`（PR #118 で Tor の第 2・3 段、PR #119 で App Store の審査の文書が入った）
- main に入ったあと、EAS Workflows（`.eas/workflows/testflight.yml`）が動いた。点検・型を計る・同じ型のビルドを探す、は通り、ネイティブが変わったので「ビルドする（ネイティブが変わった）」に進んで **error で落ちた**（2026-12-10）。TestFlight には送られていない（前の版はそのまま）
- クラウドからは Expo のログを見られなかった。落ちたわけは、まだわかっていない
- iPhone・Android の Tor の部品（Swift・Objective-C・Kotlin）は、**一度も最後まで組み立てたことがない**。Kotlin だけ、本物の部品を相手に組み立てが通っている。iPhone は `expo prebuild` と CocoaPods のつなぎ（`-ltor -lz`）までを確かめた

## やること（この順で）

1. **落ちたビルドのログを読む**（Mac には本人の Expo のログインがある）

   ```bash
   npx eas-cli@latest build:list --platform ios --limit 3
   ```

   いちばん上の errored のビルドの id で `npx eas-cli@latest build:view <id>`。出てくるログの URL（Xcode のログ・「Install pods」「Run fastlane」の手順）で、最初のエラーを見る。expo.dev の workflow の画面（https://expo.dev/accounts/itokichi/projects/sats-os-nostr/workflows）からも見られる

2. **手元で同じものを組み立てる**（main の最新で）

   ```bash
   git fetch origin && git checkout main && git pull
   npm ci
   EXPO_NO_DOTENV=1 npx expo prebuild --platform ios --clean --no-install
   cd ios && pod install && cd ..
   ```

   - prebuild のときに `plugins/withTorFramework.js` が tor.xcframework（iCepa/Tor.framework 409.17.1、約 149MB）を GitHub から取ってきて、大きさと SHA-256 を確かめ、`modules/noroshi-tor/ios/vendor/` に置く（Git・EAS には送らない）
   - 組み立て（シミュレーター、署名なし。CLAUDE.md 10-113 と同じ形）：

     ```bash
     xcodebuild -workspace ios/Noroshi.xcworkspace -scheme Noroshi -configuration Release -sdk iphonesimulator CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER= build
     ```

     （workspace・scheme の名前は `ls ios` で確かめる）。実機向け（`-sdk iphoneos`）も通るかを見る。tor.xcframework は ios-arm64 と ios-arm64_x86_64-simulator を持つ
   - EAS とまったく同じ形で試すなら `npx eas-cli@latest build --platform ios --profile production --local`
   - Android は `bash scripts/android.sh`（10-61 章）。つないだ端末がなければ `cd android && ./gradlew app:assembleRelease`（prebuild --platform android のあと）

3. **直す**。落ちそうなところ（作業者が組み立てられずに書いたところ）：
   - `modules/noroshi-tor/ios/NoroshiTorBoot.m`：Network.framework の SOCKS の関数（`nw_proxy_config_create_socksv5`・`nw_relay_hop_create` など。iOS 17 から）と、iOS 16 の `connectionProxyDictionary` の分け方。`+load` での NSURLSessionConfiguration・NSURLSession の差し替え
   - `modules/noroshi-tor/ios/TorCore/`（iCepa の ObjC を写したもの。TORThread.m と TORController.m は少し直してある）。`#import "feature/api/tor_api.h"` は podspec の `USER_HEADER_SEARCH_PATHS` で vendor の Headers を探す
   - `NoroshiTor.podspec`：`vendored_frameworks`・`libraries 'z'`・`static_framework`・`DEFINES_MODULE`、public / private のヘッダの分け方。Swift（`NoroshiTorModule.swift`・`TorWebSocketBridge.swift`・`NoroshiTorAppDelegate.swift`）から ObjC（`NoroshiTorManager.h`）が見えるか
   - `plugins/withTorFramework.js`：zip の中の `tor.a` を `libtor.a` に名前を変えている。リンクで `-ltor` が見つからないなら、ここ
   - `expo-module.config.json` の `appDelegateSubscribers`（`NoroshiTorAppDelegate`）が Expo の AppDelegate につながるか
   - Android：`modules/noroshi-tor/android/build.gradle`（tor-android 0.4.9.17、kotlin の group を外している）・`proguard-rules.pro`

4. **確かめてから出す**
   - `npm run typecheck`・`npm run lint`・`npm run check:native`・`npm run test:unit`（ネイティブだけを直したなら JS の確かめは変わらないはずだが、通しておく）
   - できれば iPhone のシミュレーターで開き、設定 → リレー → くわしい設定 →「Tor」をオン → 閉じて開き直す → 「Tor でつながっています」になるか（シミュレーターは Mac の回線で Tor につながる）
   - 新しいブランチで commit → PR → main に入れる（main に入ると EAS がビルドし直して TestFlight に送る）。`ios/`・`android/`・`modules/noroshi-tor/ios/vendor/` はコミットしない（CNG。`.gitignore` 済み）
   - 直したところと、わかったわけを、CLAUDE.md の 10-121 章（「同じ不具合を作らないための決まり」と【要確認】）と HISTORY.md に書き足す

## まだ決まっていないこと（本人に聞く）

- **暗号の輸出の申告**：`app.json` の `ios.config.usesNonExemptEncryption` は `false` のまま。Tor（OpenSSL）と DM の暗号は OS の外の暗号なので、正しくない可能性が高い。おすすめはフランスを配信から外して `true`（`docs/app-store.md` の 4）。変えるとネイティブの型が変わってビルドし直しになるので、直すビルドと一緒に入れるかを本人に聞く
- 版の番号（いまは 0.1.0。App Store なら 1.0.0 から）。これも一緒に入れるか

## 気をつけること

- 作業の決まりは CLAUDE.md の 0 章（フェーズの報告・ライブラリを足すときは理由・型と Lint を通す）と 4 章（秘密鍵・NWC の接続文字列を記録しない、暗号を自前で書かない）
- Tor の部品の決まり：Tor の道はアプリを開いたいちばん初めにだけ敷く／Tor を使っていない人には何も付けない／Tor につながるまで外へ出さない（閉じたほうに倒す）。くわしくは CLAUDE.md 10-121 章
- tor.xcframework・tor-android の版を変えるときは、出てから 2 週間たったものにし、SHA-256 を書き換える
