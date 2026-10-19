// app.json を土台に、ビルドするときの環境に合わせて少しだけ変える。
//
// プッシュ通知（aps-environment）は、無料の Apple ID（個人チーム）では実機に入れられない。
// そこで通知サーバーの URL（EXPO_PUBLIC_NOTIFY_SERVER_URL）が .env にあるときだけ、通知の機能を入れる。
// Bundle ID は IOS_BUNDLE_ID で上書きできる（個人チームで「使えない」と言われたとき用）。
module.exports = ({ config }) => {
  const pushEnabled = !!process.env.EXPO_PUBLIC_NOTIFY_SERVER_URL;
  const bundleIdentifier = process.env.IOS_BUNDLE_ID || config.ios?.bundleIdentifier;

  const plugins = (config.plugins ?? []).filter((p) => {
    const name = Array.isArray(p) ? p[0] : p;
    return pushEnabled || name !== "expo-notifications";
  });

  return {
    ...config,
    ios: { ...config.ios, bundleIdentifier },
    plugins,
  };
};
