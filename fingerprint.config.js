// アプリの「中身の型」（runtimeVersion の fingerprint）を決めるときに、数えないもの。
// EAS Update は、この型が同じビルドにだけ新しい JavaScript を届ける。ビルドするとき（EAS のサーバー）と
// 更新を送るとき（自分の Mac の npm run update）で値が変わるものを数えると、型が食い違って更新が届かなくなる。
//   - extra：build の番号（コミット）が入るので、ビルドと更新で必ず違う
//   - package.json の scripts：npm run の名前を足しただけで、ネイティブの中身は変わらない
//   - 部品が pod install・Gradle のときに作るもの（moq-audio の vendor・build）：Git に入らず、手元とビルドの中で違う
// ネイティブの部品・プラグイン・app.json の設定（アイコン・権限など）は今までどおり数える（変われば新しいビルドが要る）
const { SourceSkips } = require("expo/fingerprint");

/** @type {import("expo/fingerprint").Config} */
module.exports = {
  sourceSkips:
    SourceSkips.ExpoConfigRuntimeVersionIfString |
    SourceSkips.ExpoConfigExtraSection |
    SourceSkips.PackageJsonScriptsAll,
  ignorePaths: ["modules/*/ios/vendor/**", "modules/*/android/build/**"],
};
