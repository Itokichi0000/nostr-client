// app.json を土台に、ビルドするときの環境に合わせて少しだけ変える。
//
// プッシュ通知（aps-environment）は、無料の Apple ID（個人チーム）では実機に入れられない。
// expo-notifications は入っているだけで自動で通知の権限を足すので、
// 通知サーバーの URL（EXPO_PUBLIC_NOTIFY_SERVER_URL）が .env にないときは、最後にその権限を取り除く。
// Bundle ID は IOS_BUNDLE_ID で上書きできる（個人チームで「使えない」と言われたとき用）。
// Android のパッケージ名は ANDROID_PACKAGE で上書きできる（ほかのアプリと名前がぶつかったとき用）。
// 上の 2 つ（プッシュの権限・SceneDelegate）は iOS だけの手直しで、Android のビルドには効かない。
const fs = require("node:fs");
const path = require("node:path");
const { withAppDelegate, withFinalizedMod, withInfoPlist } = require("expo/config-plugins");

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

// iOS 27 の SDK でビルドすると、UIScene（シーン）を使わないアプリは起動した直後に止まる
// （_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption）。
// SDK 57 のひな形はまだシーンを使っていないので、SDK 58 のひな形と同じ形に直す。
// 画面（window）を作るのは AppDelegate ではなく、expo に入っている ExpoAppSceneDelegate にまかせる。
const withSceneDelegate = (config) => {
  config = withInfoPlist(config, (c) => {
    c.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: "Default Configuration",
            UISceneDelegateClassName: "$(PRODUCT_MODULE_NAME).SceneDelegate",
          },
        ],
      },
    };
    return c;
  });
  return withAppDelegate(config, (c) => {
    let src = c.modResults.contents;
    if (src.includes("class SceneDelegate")) return c;
    const startInAppDelegate =
      /\n[ \t]*window = UIWindow\(frame: UIScreen\.main\.bounds\)\n[ \t]*factory\.startReactNative\([\s\S]*?launchOptions: launchOptions\)\n/;
    if (c.modResults.language !== "swift" || !src.includes("class AppDelegate: ExpoAppDelegate {") || !startInAppDelegate.test(src)) {
      throw new Error("SceneDelegate: AppDelegate.swift が思っていた形ではありません");
    }
    src = src
      .replace("class AppDelegate: ExpoAppDelegate {", "class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {")
      .replace(startInAppDelegate, "\n");
    c.modResults.contents = src + "\nclass SceneDelegate: ExpoAppSceneDelegate {}\n";
    return c;
  });
};

module.exports = ({ config }) => {
  const pushEnabled = !!process.env.EXPO_PUBLIC_NOTIFY_SERVER_URL;
  const bundleIdentifier = process.env.IOS_BUNDLE_ID || config.ios?.bundleIdentifier;
  const androidPackage = process.env.ANDROID_PACKAGE || config.android?.package;

  return {
    ...config,
    ios: { ...config.ios, bundleIdentifier },
    android: { ...config.android, package: androidPackage },
    plugins: [...(config.plugins ?? []), withSceneDelegate, ...(pushEnabled ? [] : [withoutPush])],
  };
};
