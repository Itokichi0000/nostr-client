// アプリの「中身の型」（runtimeVersion の fingerprint）を決めるときに、数えないもの。
// EAS Update は、この型が同じビルドにだけ新しい JavaScript を届ける。ビルドするとき（EAS のサーバー）と
// 更新を送るとき（自分の Mac の npm run update）で値が変わるものを数えると、型が食い違って更新が届かなくなる。
//   - extra：build の番号（コミット）が入るので、ビルドと更新で必ず違う
//   - package.json の scripts：npm run の名前を足しただけで、ネイティブの中身は変わらない
//   - modules/noroshi-tor/ios/vendor/：prebuild のときに取ってくる tor.xcframework。手元では置いてあり、EAS では prebuild の前にない
//     （版は plugins/withTorFramework.js の SHA-256 で決まり、その JS は数える）
// ネイティブの部品・プラグイン・app.json の設定（アイコン・権限など）は今までどおり数える（変われば新しいビルドが要る）
const { SourceSkips } = require("expo/fingerprint");

/** @type {import("expo/fingerprint").Config} */
module.exports = {
  sourceSkips:
    SourceSkips.ExpoConfigRuntimeVersionIfString |
    SourceSkips.ExpoConfigExtraSection |
    SourceSkips.PackageJsonScriptsAll,
  ignorePaths: ["modules/noroshi-tor/ios/vendor/**/*"],
};
