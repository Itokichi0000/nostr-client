// 外のリンクを開く。投稿・記事・リモート署名から届く URL は他人が書いたものなので、
// http(s)・lightning・mailto 以外（javascript: など）は開かない（Web 版でスクリプトが動くのを防ぐ）。
// nostrconnect:// は openConnectUri だけで開く（記事のリンクなどに書かれた、他人の接続 URI で
// 署名アプリを開かせ、Noroshi のふりをして署名の権限を取らせないため）
import { Linking } from "react-native";

import { desktop } from "./desktop";

/** Mac 版は窓口から開く（window.open は枠の中のサイトからも来るので、Mac 版では http(s) しか開かない） */
function open(u: string) {
  const d = desktop();
  if (d?.openExternal) return d.openExternal(u);
  Linking.openURL(u).catch(() => {});
}

const SAFE = /^(https?:\/\/|lightning:|mailto:)/i;

export function isSafeUrl(url: string): boolean {
  return SAFE.test(url.trim());
}

export function openUrl(url: string) {
  const u = url.trim();
  if (!isSafeUrl(u)) return;
  open(u);
}

/**
 * ログイン画面で、このアプリが作った接続 URI（nostrconnect://）を署名アプリに渡す。
 * 開けなかったら false（iPhone は、受け取るアプリが入っていないと何も出さずに失敗する）
 */
export async function openConnectUri(uri: string): Promise<boolean> {
  const u = uri.trim();
  if (!/^nostrconnect:\/\//i.test(u)) return false;
  const d = desktop();
  if (d?.openExternal) {
    d.openExternal(u);
    return true;
  }
  return Linking.openURL(u).then(
    () => true,
    () => false,
  );
}

/** 画像・動画などに使ってよい URL か（http(s) だけ。data: や file: は、投稿やプロフィールから来たものを読み込まない） */
export function isHttpUrl(url: unknown): url is string {
  return typeof url === "string" && /^https?:\/\/[^\s]+$/i.test(url);
}

/**
 * 請求書（BOLT11）をウォレットのアプリに渡す（lightning:）。開けなかったら false
 * （iPhone は、受け取るアプリが入っていないと何も出さずに失敗する。そのときはコピー・QR コードで払ってもらう）
 */
export async function openLightningInvoice(pr: string): Promise<boolean> {
  const invoice = pr.trim().replace(/^lightning:/i, "");
  if (!/^ln[a-z0-9]{10,4000}$/i.test(invoice)) return false;
  const u = `lightning:${invoice}`;
  const d = desktop();
  if (d?.openExternal) {
    d.openExternal(u);
    return true;
  }
  return Linking.openURL(u).then(
    () => true,
    () => false,
  );
}

/**
 * ウォレットのアプリに「つなぐ」を頼む（NWC のつなぎ方 NWC-07 の nostrnwc://connect）。このアプリが作った URI だけを開く。
 * 開けなかったら false（つなぎ方に対応したウォレットのアプリが入っていない）
 */
export async function openWalletConnectUri(uri: string): Promise<boolean> {
  const u = uri.trim();
  if (!/^nostrnwc(\+[a-z0-9]{1,30})?:\/\/connect\?[^\s]{1,2000}$/i.test(u)) return false;
  return Linking.openURL(u).then(
    () => true,
    () => false,
  );
}
