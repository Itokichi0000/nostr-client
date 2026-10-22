// 外のリンクを開く。投稿・記事・リモート署名から届く URL は他人が書いたものなので、
// http(s)・lightning・mailto 以外（javascript: など）は開かない（Web 版でスクリプトが動くのを防ぐ）。
// nostrconnect:// は、ログイン画面で自分が作った接続 URI を署名アプリに渡すためのもの
import { Linking } from "react-native";

const SAFE = /^(https?:\/\/|lightning:|mailto:|nostrconnect:\/\/)/i;

export function isSafeUrl(url: string): boolean {
  return SAFE.test(url.trim());
}

export function openUrl(url: string) {
  const u = url.trim();
  if (!isSafeUrl(u)) return;
  Linking.openURL(u).catch(() => {});
}

/** 画像・動画などに使ってよい URL か（http(s) だけ。data: や file: は、投稿やプロフィールから来たものを読み込まない） */
export function isHttpUrl(url: unknown): url is string {
  return typeof url === "string" && /^https?:\/\/[^\s]+$/i.test(url);
}
