// Noroshi の Apple Watch アプリ（@bacons/apple-targets が prebuild のときに Xcode のターゲットを作る）。docs/watch-app.md
// - 通知の一覧を見る・クイック返信・リアクション。鍵は持たない（頼みを iPhone に送り、iPhone のアプリが署名する）
// - App Group は文字盤のコンプリケーション（targets/watch-widget）と未読の数を分け合うためだけに使う
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: "watch",
  name: "NoroshiWatch",
  displayName: "Noroshi",
  bundleIdentifier: ".watchkitapp",
  deploymentTarget: "10.0",
  icon: "../../assets/icon.png",
  colors: {
    $accent: "#ff8a3d",
  },
  entitlements: {
    "com.apple.security.application-groups": [`group.${config.ios.bundleIdentifier}.watch`],
  },
});
