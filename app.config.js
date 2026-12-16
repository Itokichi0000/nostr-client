// app.json を土台に、ビルドするときの環境に合わせて少しだけ変える。
//
// プッシュ通知（aps-environment）は、無料の Apple ID（個人チーム）では実機に入れられない。
// expo-notifications は入っているだけで自動で通知の権限を足すので、
// 通知サーバーの URL（EXPO_PUBLIC_NOTIFY_SERVER_URL）が .env にないときは、最後にその権限を取り除く。
// Bundle ID は IOS_BUNDLE_ID で上書きできる（個人チームで「使えない」と言われたとき用）。
// Android のパッケージ名は ANDROID_PACKAGE で上書きできる（ほかのアプリと名前がぶつかったとき用）。
// 上の 2 つ（プッシュの権限・SceneDelegate）と、カメラ・マイクの説明文は iOS だけの手直しで、Android のビルドには効かない。
// EAS Build で作るときは、コミットとビルドの種類を extra.buildId に入れる（設定 → アプリの情報 の「build」に出る）。
const fs = require("node:fs");
const path = require("node:path");
const { withAndroidManifest, withAppDelegate, withFinalizedMod, withGradleProperties, withInfoPlist } = require("expo/config-plugins");
// iPhone の Tor の本体（tor.xcframework）を prebuild のときに取ってきて確かめる（docs/notes/tor-native.md・CLAUDE.md 10-120 章）
const withTorFramework = require("./plugins/withTorFramework");
// Zapstore 用の Android の APK から Google のライブラリを外す（NOROSHI_NO_GOOGLE=1 のときだけ。plugins/withoutGoogle.js）
const withoutGoogle = require("./plugins/withoutGoogle");

// 名刺の交換の NFC カード（satsosnostr://meet/…）にかざすと、Android が Noroshi を開くように（2026-11-19。lib/nfc.ts）。
// app.json の intentFilters は action の頭に android.intent.action. を付けてしまうので、ここで足す
const withNfcMeetIntent = (config) =>
  withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application?.[0];
    const main = app?.activity?.find((a) => a.$?.["android:name"] === ".MainActivity");
    if (!main) return c;
    main["intent-filter"] = main["intent-filter"] ?? [];
    const has = main["intent-filter"].some((f) => f.action?.some((a) => a.$?.["android:name"] === "android.nfc.action.NDEF_DISCOVERED"));
    if (!has)
      main["intent-filter"].push({
        action: [{ $: { "android:name": "android.nfc.action.NDEF_DISCOVERED" } }],
        category: [{ $: { "android:name": "android.intent.category.DEFAULT" } }],
        data: [{ $: { "android:scheme": "satsosnostr", "android:host": "meet" } }],
      });
    return c;
  });

// Android の Tor の部品（info.guardianproject:tor-android 0.4.9.17）は、API 37 で組み立てることを求める（2026-12-11）。
// Expo の Gradle の設定は gradle.properties の android.compileSdkVersion を読む（targetSdk は変えない）
const ANDROID_COMPILE_SDK = "37";
const withAndroidCompileSdk = (config) =>
  withGradleProperties(config, (c) => {
    c.modResults = c.modResults.filter((p) => !(p.type === "property" && p.key === "android.compileSdkVersion"));
    c.modResults.push({ type: "property", key: "android.compileSdkVersion", value: ANDROID_COMPILE_SDK });
    return c;
  });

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

// App Store Connect は、カメラ・マイクの API を含むアプリに説明文がないと受け付けない（ITMS-90683）。
// expo-image-picker（写真の選択）と expo-audio（効果音）はその API を含むが、Noroshi は使わない。
// 両方のプラグインは cameraPermission などを false にすると説明文を消すので、そのあとに書き足す
// （Info.plist の手直しは、あとに並べたプラグインのものほど先に動く。だから plugins の先頭に置く）。
// 許可を求めることはないので、iPhone の画面にこの文が出ることはない。
const UNUSED_PURPOSES = {
  NSCameraUsageDescription: "Noroshi はカメラを使いません（写真の選択に使う部品にカメラの機能が含まれているための記載です）",
  NSMicrophoneUsageDescription: "Noroshi はマイクを使いません（効果音・動画の再生に使う部品に録音の機能が含まれているための記載です）",
};
const withUnusedPurposes = (config) =>
  withInfoPlist(config, (c) => {
    for (const [key, text] of Object.entries(UNUSED_PURPOSES)) c.modResults[key] ??= text;
    return c;
  });

/** 作ったコードの番号。手元で作るとき・Mac 版は EXPO_PUBLIC_BUILD_ID を渡す。EAS Build はコミットから作る */
function buildId() {
  if (process.env.EXPO_PUBLIC_BUILD_ID) return process.env.EXPO_PUBLIC_BUILD_ID;
  const commit = process.env.EAS_BUILD_GIT_COMMIT_HASH;
  if (!commit) return undefined;
  return `${commit.slice(0, 7)} · EAS ${process.env.EAS_BUILD_PROFILE ?? ""}`.trim();
}

module.exports = ({ config }) => {
  // NOROSHI_NO_PUSH=1（eas.json の production.env）のときは、.env に URL があっても権限を外す。
  // EAS Build は手元（.env を読む）とサーバー（.env がない）で中身の型（fingerprint）を比べるので、手元の .env で型が変わると止まる
  const pushEnabled = !!process.env.EXPO_PUBLIC_NOTIFY_SERVER_URL && process.env.NOROSHI_NO_PUSH !== "1";
  const bundleIdentifier = process.env.IOS_BUNDLE_ID || config.ios?.bundleIdentifier;
  const androidPackage = process.env.ANDROID_PACKAGE || config.android?.package;
  const noGoogle = process.env.NOROSHI_NO_GOOGLE === "1";
  // NOROSHI_NO_WATCH=1 のときは Apple Watch のアプリ（targets/watch・targets/watch-widget）を作らない。
  // 無料の Apple ID（個人チーム）で App Group などの署名が通らないとき用（docs/watch-app.md）
  const noWatch = process.env.NOROSHI_NO_WATCH === "1";
  const basePlugins = (config.plugins ?? []).filter((p) => !(noWatch && (p === "@bacons/apple-targets" || (Array.isArray(p) && p[0] === "@bacons/apple-targets"))));

  return {
    ...config,
    // APPLE_TEAM_ID：Apple Watch のターゲット（@bacons/apple-targets）にも同じチームを入れる。なければ Xcode で選ぶ（docs/watch-app.md）
    ios: { ...config.ios, bundleIdentifier, ...(process.env.APPLE_TEAM_ID ? { appleTeamId: process.env.APPLE_TEAM_ID } : {}) },
    android: { ...config.android, package: androidPackage },
    extra: { ...config.extra, buildId: buildId(), ...(noGoogle ? { noGoogle: true } : {}) },
    // Zapstore 版は Expo の更新サーバー（u.expo.dev）に問い合わせない。開くたびに第三者へ届く通信になり、
    // Zapstore が確かめた APK と違うコードをあとから届けられる形にもなるため（2026-12-11）。直しは APK を出し直して届ける
    ...(noGoogle ? { updates: { enabled: false, checkAutomatically: "NEVER" } } : {}),
    // withoutGoogle は先頭に置く（後ろのプラグインほど先に動くので、expo-notifications が足した FCM の meta-data を最後に消せる）
    plugins: [...(noGoogle ? [withoutGoogle] : []), withUnusedPurposes, ...basePlugins, withSceneDelegate, withNfcMeetIntent, withAndroidCompileSdk, withTorFramework, ...(pushEnabled ? [] : [withoutPush])],
  };
};
