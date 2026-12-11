// Zapstore に出す Android 版（eas.json の android-apk、EXPO_PUBLIC_ZAPSTORE=1）かどうか。
// Zapstore の利用者は Google を避け、プライバシーを重く見る人が多いので、この版だけ次のようにしている（2026-12-11）：
//   - 外のサービスに自動でつながる機能は、オフで始める（リンクのプレビュー・mempool.space の流れ星）。設定でいつでもオンにできる
//   - 翻訳で Google 翻訳を開かない（翻訳サーバーを自分で入れたときだけ訳す）
// ネイティブ側（Google のライブラリ・Expo の更新サーバー・使わない権限を外す）は app.config.js と plugins/withoutGoogle.js。
export const ZAPSTORE_BUILD = process.env.EXPO_PUBLIC_ZAPSTORE === "1";
