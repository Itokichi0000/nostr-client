// Noroshi の Apple Watch の文字盤コンプリケーション（未読の数）。ウォッチのアプリ（targets/watch）の中に入る。docs/watch-app.md
// 数は App Group の UserDefaults から読む（ウォッチのアプリが一覧を受け取ったときに書く）
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: "watch-widget",
  name: "NoroshiWatchWidget",
  displayName: "Noroshi",
  bundleIdentifier: ".watchkitapp.complication",
  deploymentTarget: "10.0",
  colors: {
    $accent: "#ff8a3d",
  },
  entitlements: {
    "com.apple.security.application-groups": [`group.${config.ios.bundleIdentifier}.watch`],
  },
});
