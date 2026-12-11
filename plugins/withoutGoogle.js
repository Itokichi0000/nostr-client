// Zapstore に出す Android の APK から、Google のライブラリを外す（2026-12-11。NOROSHI_NO_GOOGLE=1 のときだけ）。
//
// Zapstore の掲載ページに「Google services」「Shares data」の印が付いていた（利用者のコメントでも言われた）。
// 入っていたのは 2 つだけで、どちらも Noroshi は使っていない：
//   - expo-notifications → com.google.firebase:firebase-messaging（FCM。google-services.json がないので Android では元から動かない。
//     アプリを閉じているあいだの通知は自分の通知サーバー＋ntfy で届ける。CLAUDE.md の通知の章）
//   - expo-application → com.android.installreferrer（Play ストアの「どこから入れたか」。Noroshi は呼ばない）
// 部品（ライブラリのモジュール）は今のまま組み立て、アプリの APK に詰めるとき（*RuntimeClasspath）だけ外す。
// FCM の受け口（ExpoFirebaseMessagingService）と FCM 用の meta-data は、マニフェストからも外す。
// 外したクラスを呼ぶと止まるので、Android でプッシュの登録をしない（src/nostr/push.ts が extra.noGoogle を見る）。
// アプリの中の通知（ローカル通知・チャンネル・権限）は expo-notifications のままで動く。
const { withAndroidManifest, withAppBuildGradle } = require("expo/config-plugins");

const MARK = "// @noroshi-no-google";
const GROUPS = ["com.google.firebase", "com.google.android.gms", "com.google.android.datatransport", "com.android.installreferrer"];
const FCM_SERVICE = "expo.modules.notifications.service.ExpoFirebaseMessagingService";
// expo-image-picker が足す、止まったままの目印（Play 開発者サービスに写真の選択画面を頼むためのもの）。
// 中身はないが Zapstore は名前で Google の部品と見なすので外す（古い Android ではふつうのファイル選択になる）
const GMS_MODULE_DEPS = "com.google.android.gms.metadata.ModuleDependencies";
const REMOVED_SERVICES = [FCM_SERVICE, GMS_MODULE_DEPS];
// 本番では使わない権限。React Native の開発用の画面（ほかのアプリの上に重ねる）のためにライブラリが足す。
// Zapstore の利用者は権限を見て選ぶので、Zapstore 版からは外す
const REMOVED_PERMISSIONS = ["android.permission.SYSTEM_ALERT_WINDOW"];

const GRADLE = `
${MARK}（plugins/withoutGoogle.js が足す。Zapstore 用の APK に Google のライブラリを入れない）
configurations.configureEach { c ->
  if (c.name.endsWith("RuntimeClasspath")) {
${GROUPS.map((g) => `    c.exclude group: "${g}"`).join("\n")}
  }
}
`;

const withoutGoogle = (config) => {
  config = withAppBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes(MARK)) c.modResults.contents += GRADLE;
    return c;
  });
  config = withAndroidManifest(config, (c) => {
    const manifest = c.modResults.manifest;
    manifest.$ = { ...manifest.$, "xmlns:tools": "http://schemas.android.com/tools" };
    const app = manifest.application?.[0];
    if (!app) return c;
    app["meta-data"] = (app["meta-data"] ?? []).filter((m) => !m.$?.["android:name"]?.startsWith("com.google.firebase."));
    app.service = (app.service ?? []).filter((s) => !REMOVED_SERVICES.includes(s.$?.["android:name"]));
    for (const name of REMOVED_SERVICES) app.service.push({ $: { "android:name": name, "tools:node": "remove" } });
    manifest["uses-permission"] = (manifest["uses-permission"] ?? []).filter((p) => !REMOVED_PERMISSIONS.includes(p.$?.["android:name"]));
    for (const name of REMOVED_PERMISSIONS) manifest["uses-permission"].push({ $: { "android:name": name, "tools:node": "remove" } });
    return c;
  });
  return config;
};

module.exports = withoutGoogle;
module.exports.GROUPS = GROUPS;
module.exports.REMOVED_PERMISSIONS = REMOVED_PERMISSIONS;
