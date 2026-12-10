# Tor 第 2 段（Android）・第 3 段（iPhone）：ネイティブの部品の取り決め

2026-12-10。本人の依頼「第二段階も第三段階も全部実装して」。第 1 段（Mac アプリ）は CLAUDE.md 10-120 章。
JS の窓口の形（`src/nostr/tor/providerTypes.ts`・`torMath.ts` の `TorStatus`）は第 1 段のまま使う。

## 置き場所

- `modules/noroshi-tor/`（Expo のローカルの部品。`./modules` は Expo が自動でつなぐ。NIP-55 の `modules/nip55-signer` と同じ形）
  - `expo-module.config.json`：platforms `["android", "ios"]`、Android は `expo.modules.noroshitor.NoroshiTorModule` と
    `expo.modules.noroshitor.NoroshiTorPackage`（ApplicationLifecycleListener を返す）、iOS は `NoroshiTorModule` と
    AppDelegateSubscriber `NoroshiTorAppDelegate`
  - `android/`：build.gradle（`info.guardianproject:tor-android:0.4.9.17`。jtorctl 0.4.5.7 はこれが連れてくる）
  - `ios/`：`NoroshiTor.podspec`、Swift と ObjC。Tor の本体は `tor.xcframework`（iCepa/Tor.framework 409.17.1 のリリースの
    `tor.xcframework.zip`、sha256 `14e7875f5452cdbfd0fbc4efbaa1b4d16855a7fa94d42580adf4d73adeb241d1`。tor 0.4.9.17）を
    prebuild のときに取ってきて確かめる（`plugins/withTorFramework.js` が `ios/vendor/` に置く。Git に入れない）。
    TORController・TORConfiguration・TORThread など（MIT）は iCepa/Tor.framework 409.17.1 の `Sources/TorCore`・`Sources/CTor` を写して入れる
- ネイティブの部品の名前（JS の `requireOptionalNativeModule`）：`NoroshiTor`

## JS から見た形

```ts
type NativeStatus = {
  enabled: boolean;              // 本人がオンにしているか（端末に覚えた印）
  phase: "off" | "starting" | "connected" | "failed";
  progress: number;              // 0〜100（bootstrap）
  reason: string | null;         // 鍵だけ："restart-required" | "spawn-failed" | "exited" | "bootstrap-error" | "timeout"
  routes: { websocket: boolean; fetch: boolean; images: boolean; video: boolean };
  needsRestart: boolean;         // オフにしたが、開き直すまで Tor のまま
  activeThisLaunch: boolean;     // 今回の起動で Tor の道を敷いたか
};
getStatus(): NativeStatus                        // 同期
setEnabled(on: boolean): Promise<NativeStatus>   // 印を覚える
relaunch(): void                                 // Android：アプリを開き直す。iPhone：何もしない
// イベント "onStatus"（NativeStatus）
// iPhone だけ：WebSocket（Tor の道で開く）
wsConnect(id: number, url: string, protocols: string[], headers: Record<string, string>): void
wsSend(id: number, text: string): void
wsSendBinary(id: number, base64: string): void
wsClose(id: number, code: number, reason: string): void
// イベント "onWsOpen" {id, protocol} / "onWsMessage" {id, data, binary}（binary なら data は base64）/
//          "onWsError" {id, message} / "onWsClose" {id, code, reason, wasClean}
```

## 決まり

- **Tor の道を敷くのは、起動のいちばん初めだけ**（印がオンのとき）。途中で敷き直さない（すでに作られた通信の部品・使い回しの接続に、ふつうの道が残るため）。
  - オンにした：印を覚え、今回の起動で敷いていなければ `reason: "restart-required"`・`phase: "failed"` を返す。JS は Android なら `relaunch()`、iPhone なら「閉じて開き直して」と出す。そのあいだ JS の関所は全部止める
  - オフにした：印を消す。今回の起動は Tor のまま（`needsRestart: true`）。Tor を止めない（止めると Tor の道の通信が止まるだけで、漏れはしないが使えない）
- **閉じたほうに倒す**：Tor の道を敷いたあと、Tor がつながっていないあいだの通信は、つながらない場所（127.0.0.1:9）へ向けて失敗させる。ふつうの道に戻さない
- このパソコン（127.0.0.1・localhost・::1）だけは Tor に通さない（開発のテスト用リレー。外へは出ない）
- 名前の問い合わせ（DNS）を端末でしない：SOCKS に名前のまま渡す（Android：OkHttp は SOCKS のとき `InetSocketAddress.createUnresolved` で渡す。iPhone：SOCKSv5 の proxyConfigurations）
- Tor 自身の通信（C の tor のソケット）は道を通らない（Java の ProxySelector・URLSession の設定の外）

### Android

- `ApplicationLifecycleListener.onCreate`（React Native の部品ができる前）で、印がオンなら：
  - `ProxySelector.setDefault(TorProxySelector)`（OkHttp・HttpURLConnection・Glide・ExoPlayer・expo-file-system・expo-updates がこれを読む）
  - `OkHttpClientProvider.setOkHttpClientFactory`（React Native の fetch・WebSocket・expo-image）で `.proxySelector(TorProxySelector)` を付けた client
  - TorService を起動して bind。`STATUS_ON`（回路ができた）で connected、`getSocksPort()` を selector に渡す。進みは `status/bootstrap-phase` を読む
- routes：connected なら 4 つとも true

### iPhone

- ObjC の `+load`（main より前）で、印がオンなら `NSURLSessionConfiguration` の `defaultSessionConfiguration`・`ephemeralSessionConfiguration` を差し替え、
  SOCKSv5 の 127.0.0.1:39050（iOS 17 から `proxyConfigurations`、それより前は `connectionProxyDictionary`）を付ける
  （React Native の fetch・SDWebImage（expo-image）・expo-file-system・expo-updates）
- `didFinishLaunching` で TORThread を起動（`--SocksPort 127.0.0.1:39050`、データは Application Support）、TORController で bootstrap を見る
- WebSocket は React Native の部品（SocketRocket）が設定を読まないので、Tor の道の `URLSessionWebSocketTask` を `wsConnect` などで出す。
  JS は Tor の道を敷いた起動のときだけ、グローバルの WebSocket をこれに替える（`src/nostr/tor/torWebSocket.ts`）
- 動画（AVPlayer）は Tor に通せない：routes.video は false（JS が再生させない）
- routes：connected なら websocket・fetch・images が true、video は false
