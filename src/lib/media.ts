// 投稿の写真・動画と、どのアプリから来た投稿か。
// 写真アプリ（Olas など）の写真の投稿（kind 20、NIP-68）と短い動画（kind 21・22、NIP-71）は、本文ではなく imeta タグに写真・動画が入る
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { parseContent, type ImageMeta } from "./content";
import { isHttpUrl } from "./openUrl";

export const PICTURE_KIND = 20;
export const VIDEO_KINDS = [21, 22];
export const LIVE_KIND = 30311;

export type MediaImage = { url: string; meta?: ImageMeta };
export type Media = { images: MediaImage[]; videos: { url: string; thumb?: string }[] };

type Tagged = Pick<NDKEvent, "content" | "tags"> & { kind?: number };

/** imeta タグ（NIP-92）の中身を名前ごとに */
function imetaFields(tag: string[]): Map<string, string> {
  const fields = new Map<string, string>();
  for (const part of tag.slice(1)) {
    const i = part.indexOf(" ");
    if (i > 0 && !fields.has(part.slice(0, i))) fields.set(part.slice(0, i), part.slice(i + 1));
  }
  return fields;
}

/** imeta タグに入っている写真・動画（kind 20・21・22 の中身） */
export function mediaFromTags(tags: string[][]): Media {
  const images: MediaImage[] = [];
  const videos: Media["videos"] = [];
  for (const t of tags) {
    if (t[0] !== "imeta") continue;
    const f = imetaFields(t);
    const url = f.get("url");
    if (!isHttpUrl(url)) continue;
    const mime = f.get("m") ?? "";
    const [w, h] = (f.get("dim") ?? "").split("x").map(Number);
    if (mime.startsWith("video/") || /\.(mp4|mov|webm|m4v|m3u8)(\?|$)/i.test(url)) {
      const thumb = f.get("image");
      videos.push({ url, thumb: isHttpUrl(thumb) ? thumb : undefined });
    } else {
      images.push({ url, meta: { width: w > 0 ? w : undefined, height: h > 0 ? h : undefined, blurhash: f.get("blurhash"), alt: f.get("alt"), mime } });
    }
  }
  return { images, videos };
}

const cache = new WeakMap<object, Media>();

/** 投稿の写真・動画（本文の URL と imeta タグの両方から。同じ URL は 1 回） */
export function mediaOf(event: Tagged): Media {
  const hit = cache.get(event);
  if (hit) return hit;
  const images: MediaImage[] = [];
  const videos: Media["videos"] = [];
  const seen = new Set<string>();
  for (const seg of parseContent(event.content, event.tags)) {
    if (seg.type === "image" && !seen.has(seg.url)) {
      seen.add(seg.url);
      images.push({ url: seg.url, meta: seg.meta });
    } else if (seg.type === "video" && !seen.has(seg.url)) {
      seen.add(seg.url);
      videos.push({ url: seg.url });
    }
  }
  if (event.kind === PICTURE_KIND || (event.kind !== undefined && VIDEO_KINDS.includes(event.kind))) {
    const tagged = mediaFromTags(event.tags);
    for (const img of tagged.images) {
      if (seen.has(img.url)) continue;
      seen.add(img.url);
      images.push(img);
    }
    for (const v of tagged.videos) {
      if (seen.has(v.url)) continue;
      seen.add(v.url);
      videos.push(v);
    }
  }
  const out = { images, videos };
  cache.set(event, out);
  return out;
}

export function hasMedia(event: Tagged): boolean {
  const m = mediaOf(event);
  return m.images.length > 0 || m.videos.length > 0;
}

/** いちばん上に出す絵（写真か、動画の表紙） */
export function coverOf(event: Tagged): MediaImage | undefined {
  const m = mediaOf(event);
  if (m.images[0]) return m.images[0];
  const thumb = m.videos.find((v) => v.thumb)?.thumb;
  return thumb ? { url: thumb } : undefined;
}

/** どのアプリから来た投稿か（ブリッジの proxy タグ・client タグ・種類から） */
export function sourceOf(event: Pick<NDKEvent, "tags" | "kind">): string {
  const proxy = event.tags.find((t) => t[0] === "proxy" && t[2]);
  if (proxy) {
    const url = proxy[1] ?? "";
    // Bluesky の投稿は Bridgy Fed（bsky.brid.gy）で Fediverse に出て、Mostr で Nostr に届く
    if (/^https?:\/\/bsky\.brid\.gy\//i.test(url)) return "Bluesky";
    if (proxy[2] === "activitypub") return /misskey|sharkey|firefish/i.test(url) ? "Misskey" : "Mastodon・Fediverse";
    if (proxy[2] === "atproto") return "Bluesky";
    return proxy[2];
  }
  const client = event.tags.find((t) => t[0] === "client" && t[1])?.[1];
  if (client) return client.slice(0, 24);
  if (event.kind === PICTURE_KIND) return "写真アプリ";
  if (event.kind !== undefined && VIDEO_KINDS.includes(event.kind)) return "短い動画";
  return "Nostr";
}

/** URL の最後のファイル名（窓のタイトルに使う）。壊れた %XX でも落ちない */
export function fileNameOf(url: string): string {
  const name = (url.split("/").pop()?.split("?")[0] ?? "").slice(0, 80) || "image";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
