// app.json を土台に、ビルドするときの環境に合わせて少しだけ変える。
//
// プッシュ通知（aps-environment）は、無料の Apple ID（個人チーム）では実機に入れられない。
// expo-notifications は入っているだけで自動で通知の権限を足すので、
// 通知サーバーの URL（EXPO_PUBLIC_NOTIFY_SERVER_URL）が .env にないときは、最後にその権限を取り除く。
// Bundle ID は IOS_BUNDLE_ID で上書きできる（個人チームで「使えない」と言われたとき用）。
const fs = require("node:fs");
const path = require("node:path");
const { withFinalizedMod } = require("expo/config-plugins");

// ほかのプラグインがすべて書き終わったあとに、.entitlements から aps-environment を消す
const withoutPush = (config) =>
  withFinalizedMod(config, [
    "ios",
    async (c) => {
      const root = c.modRequest.platformProjectRoot;
      for (const dir of fs.readdirSync(root)) {
        const file = path.join(root, dir, `${dir}.entitlements`);
        if (!fs.existsSync(file)) continue;
        const xml = fs.readFileSync(file, "utf8");
        fs.writeFileSync(file, xml.replace(/\s*<key>aps-environment<\/key>\s*<string>[^<]*<\/string>/, ""));
      }
      return c;
    },
  ]);

module.exports = ({ config }) => {
  const pushEnabled = !!process.env.EXPO_PUBLIC_NOTIFY_SERVER_URL;
  const bundleIdentifier = process.env.IOS_BUNDLE_ID || config.ios?.bundleIdentifier;

  return {
    ...config,
    ios: { ...config.ios, bundleIdentifier },
    plugins: pushEnabled ? config.plugins : [...(config.plugins ?? []), withoutPush],
  };
};
