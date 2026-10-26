// 他人が書いた写真・音声・ファイルの URL を、読み込んでよいか。https だけ。
// 開発のテスト用リレーのとき（relayMode が dev）だけ、このパソコンの http も（自動の確認の画像サーバー）。
// 公開の設定で localhost を許すと、フォローの人の投稿ひとつで、見た人の端末に自分自身への GET を送らせられる
import { usePrefs } from "./prefs";

const HTTPS = /^https:\/\/[^\s]+$/i;
const LOCAL_HTTP = /^http:\/\/(localhost|127\.0\.0\.1)[:/][^\s]*$/i;

export function isMediaUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length > 4096) return false;
  if (HTTPS.test(url)) return true;
  return usePrefs.getState().relayMode === "dev" && LOCAL_HTTP.test(url);
}
