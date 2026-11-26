// イベントに付けるタグの組み立て（画面の部品もライブラリも持たない。Node のテストからも読む）。
// 画像の imeta（NIP-92）・カスタム絵文字（NIP-30）・DM のファイルメッセージ（NIP-17 の kind 15）

import { parseUrl } from "./urlParts";

/**
 * Blossom の認可（kind 24242）の server タグ（BUD-11）。認可を、置くつもりのサーバーだけで使えるようにする
 * （受け取ったサーバーが、同じ認可をほかのサーバーで使い回せないように）。値はドメイン名だけ（小文字・ポートなし）
 */
export function blossomServerTags(servers: readonly string[]): string[][] {
  const hosts = new Set<string>();
  for (const s of servers) {
    const u = parseUrl(s);
    if (!u || (u.protocol !== "https:" && u.protocol !== "http:")) continue;
    const host = u.hostname.replace(/\.$/, "");
    if (host && !host.startsWith("[")) hosts.add(host);
  }
  return [...hosts].map((h) => ["server", h]);
}

/** 置き終わった画像・動画（lib/upload.ts の UploadedMedia と同じ形） */
export type TagMedia = { url: string; sha256: string; mime: string; size: number; width?: number; height?: number; alt?: string };

/** NIP-92 の imeta タグ（画像の種類・ハッシュ・大きさ・説明） */
export function imetaTag(m: TagMedia): string[] {
  const tag = ["imeta", `url ${m.url}`, `m ${m.mime}`, `x ${m.sha256}`, `size ${m.size}`];
  if (m.width && m.height) tag.push(`dim ${m.width}x${m.height}`);
  if (m.alt?.trim()) tag.push(`alt ${m.alt.trim().replace(/\s+/g, " ")}`);
  return tag;
}

/**
 * NIP-30 のカスタム絵文字のタグ。set：絵文字パックの座標（パックから選んだとき。見た人がそのパックを開ける）
 */
export function emojiTag(shortcode: string, url: string, set?: string): string[] {
  return set ? ["emoji", shortcode, url, set] : ["emoji", shortcode, url];
}

/** カスタム絵文字のリアクション（kind 7）の中身：:shortcode: */
export const emojiContent = (shortcode: string) => `:${shortcode}:`;

/** 暗号化して置いたファイル（nostr/dm/types.ts の DmFile と同じ形） */
export type TagFile = { mime: string; key: string; nonce: string; hash?: string; size?: number; dim?: string };

/**
 * NIP-17 のファイルメッセージ（kind 15）のタグ。中身（content）は暗号文の URL。
 * 鍵と nonce は、封筒（NIP-59）で包んだ rumor の中にだけ入る
 */
export function dmFileTags(f: TagFile): string[][] {
  const tags: string[][] = [
    ["file-type", f.mime],
    ["encryption-algorithm", "aes-gcm"],
    ["decryption-key", f.key],
    ["decryption-nonce", f.nonce],
  ];
  if (f.hash) tags.push(["x", f.hash]);
  if (f.size) tags.push(["size", String(f.size)]);
  if (f.dim) tags.push(["dim", f.dim]);
  return tags;
}
