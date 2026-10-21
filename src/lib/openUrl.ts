// 外のリンクを開く。投稿・記事・リモート署名から届く URL は他人が書いたものなので、
// http(s)・lightning・mailto 以外（javascript: など）は開かない（Web 版でスクリプトが動くのを防ぐ）
import { Linking } from "react-native";

const SAFE = /^(https?:\/\/|lightning:|mailto:)/i;

export function isSafeUrl(url: string): boolean {
  return SAFE.test(url.trim());
}

export function openUrl(url: string) {
  const u = url.trim();
  if (!isSafeUrl(u)) return;
  Linking.openURL(u).catch(() => {});
}
