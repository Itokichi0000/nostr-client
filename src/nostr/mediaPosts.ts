// 写真の投稿（NIP-68 kind 20）と動画の投稿（NIP-71 kind 21・22・34235・34236）を読む・作る。
// 中身は imeta（NIP-92）に入っている。他人が書いた URL は isMediaUrl を通したものだけを使う
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { Platform } from "react-native";

import { cleanBlurhash, type Block, type ImageMeta } from "@/lib/content";
import { isMediaUrl } from "@/lib/mediaUrl";
import type { UploadedMedia } from "@/lib/upload";
import { t } from "@/i18n";
import { CUSTOM_TAGS } from "./customEvents";

/** 写真の投稿（NIP-68） */
export const PICTURE_KIND = 20;
/** 動画の投稿（NIP-71）：ふつう・縦の短い動画・置き換え型のふつう・置き換え型の縦の短い動画 */
export const VIDEO_KIND = 21;
export const SHORT_VIDEO_KIND = 22;
export const ADDR_VIDEO_KIND = 34235;
export const ADDR_SHORT_VIDEO_KIND = 34236;
export const VIDEO_KINDS = [VIDEO_KIND, SHORT_VIDEO_KIND, ADDR_VIDEO_KIND, ADDR_SHORT_VIDEO_KIND];
/** タイムラインに一緒に並べる、写真・動画の投稿の kind */
export const MEDIA_KINDS = [PICTURE_KIND, ...VIDEO_KINDS];

const ADDRESSABLE = new Set([ADDR_VIDEO_KIND, ADDR_SHORT_VIDEO_KIND]);
const SHORT = new Set([SHORT_VIDEO_KIND, ADDR_SHORT_VIDEO_KIND]);
/** Noroshi の Kemuri（ストーリー）の印（stories.ts の STORY_TAG と同じ値。読み込みの順番で循環しないよう、ここにも書く） */
const STORY_TAG = CUSTOM_TAGS.story;
const HIGHLIGHT_TAG = CUSTOM_TAGS.storyHighlight;

export const isVideoKind = (kind: number | undefined) => kind !== undefined && VIDEO_KINDS.includes(kind);
export const isPictureKind = (kind: number | undefined) => kind === PICTURE_KIND;

/** imeta の 1 つ（同じ名前が何度も出るもの＝image・fallback は配列に） */
type Imeta = { url?: string; m?: string; dim?: string; alt?: string; blurhash?: string; x?: string; duration?: string; image: string[] };

/** imeta タグを読む（長すぎるもの・多すぎるものは捨てる） */
function readImetas(tags: string[][]): Imeta[] {
  const out: Imeta[] = [];
  for (const t of tags) {
    if (t[0] !== "imeta" || out.length >= 20) continue;
    const m: Imeta = { image: [] };
    for (const part of t.slice(1, 40)) {
      if (typeof part !== "string" || part.length > 4200) continue;
      const i = part.indexOf(" ");
      if (i <= 0) continue;
      const key = part.slice(0, i);
      const value = part.slice(i + 1).trim();
      if (key === "image" || key === "thumb") m.image.push(value);
      else if (key === "url" || key === "m" || key === "dim" || key === "alt" || key === "blurhash" || key === "x" || key === "duration") m[key] = value;
    }
    out.push(m);
  }
  return out;
}

const tagValue = (tags: string[][], name: string) => tags.find((t) => t[0] === name && typeof t[1] === "string")?.[1];

function dims(dim: string | undefined): { width?: number; height?: number } {
  const m = dim?.match(/^(\d{1,5})x(\d{1,5})$/);
  if (!m) return {};
  const w = Number(m[1]);
  const h = Number(m[2]);
  return w > 0 && h > 0 ? { width: w, height: h } : {};
}

// ─── 写真（kind 20） ─────────────────────────────

export type PictureImage = { url: string; meta?: ImageMeta };

/** 写真の投稿の写真（imeta の順。画像でないもの・読めない URL は捨てる） */
export function pictureImages(e: { kind?: number; tags: string[][] }): PictureImage[] {
  if (!isPictureKind(e.kind)) return [];
  const out: PictureImage[] = [];
  const seen = new Set<string>();
  for (const m of readImetas(e.tags)) {
    if (!m.url || !isMediaUrl(m.url) || seen.has(m.url)) continue;
    if (m.m && !m.m.startsWith("image/")) continue;
    seen.add(m.url);
    out.push({ url: m.url, meta: { ...dims(m.dim), blurhash: cleanBlurhash(m.blurhash), alt: m.alt?.slice(0, 500), mime: m.m } });
    if (out.length >= 20) break;
  }
  return out;
}

/**
 * Noroshi の Kemuri（ストーリー）か。タイムラインには出さない。
 * Kemuri のハイライト（遊び機能 storyHighlights。期限なしで上げ直した写真）も同じく出さない（プロフィールのハイライトのカードだけに出す）
 */
export const isStoryEvent = (e: Pick<NDKEvent, "tags">) => e.tags.some((t) => (t[0] === "t" && t[1] === STORY_TAG) || t[0] === HIGHLIGHT_TAG);

/**
 * 写真の投稿（kind 20）のタグ。写真ごとの imeta は送る側（imetaTag）で足し、ここでは探すための m・x と、
 * 写真の投稿を知らないクライアント向けの説明（alt、NIP-31）を足す
 */
export function pictureTags(images: UploadedMedia[], description: string): string[][] {
  const tags: string[][] = [];
  for (const mime of new Set(images.map((m) => m.mime))) tags.push(["m", mime]);
  for (const m of images) tags.push(["x", m.sha256]);
  const head = description.trim().replace(/\s+/g, " ").slice(0, 80);
  tags.push(["alt", head ? t("写真の投稿：{text}", { text: head }) : t("写真の投稿")]);
  return tags;
}

/** 写真として出せる添付か（画像だけで、1 つ以上） */
export const canPostAsPicture = (media: { mime: string }[]) => media.length > 0 && media.every((m) => m.mime.startsWith("image/"));

// ─── 動画（kind 21・22・34235・34236） ─────────────────

export type VideoInfo = {
  url: string;
  mime?: string;
  title?: string;
  thumb?: string;
  /** 長さ（秒） */
  duration?: number;
  /** 幅 / 高さ（わからなければ undefined） */
  aspect?: number;
  /** 縦の短い動画（kind 22・34236。縦長の動画も） */
  short: boolean;
  blurhash?: string;
};

const isHls = (url: string) => /\.m3u8(\?|$)/i.test(url);

/** 動画の投稿を読む（再生できる URL がなければ null） */
export function parseVideo(e: { kind?: number; tags: string[][] }): VideoInfo | null {
  if (!isVideoKind(e.kind)) return null;
  const metas = readImetas(e.tags).filter((m) => m.url && isMediaUrl(m.url) && (!m.m || m.m.startsWith("video/") || m.m === "application/x-mpegURL"));
  // ブラウザ（Chrome・Mac アプリ）は HLS を読めないので、ほかの形があればそちらを選ぶ
  const playable = (m: Imeta) => Platform.OS !== "web" || !isHls(m.url!);
  const pick = metas.find((m) => playable(m) && m.m?.startsWith("video/")) ?? metas.find(playable) ?? metas[0];
  // 以前の形（url・thumb・image のタグ）
  const legacy = tagValue(e.tags, "url");
  const url = pick?.url ?? (legacy && isMediaUrl(legacy) ? legacy : undefined);
  if (!url) return null;
  const thumb = [...(pick?.image ?? []), ...metas.flatMap((m) => m.image), tagValue(e.tags, "image"), tagValue(e.tags, "thumb")].find(
    (u): u is string => !!u && isMediaUrl(u),
  );
  const rawDuration = Number(pick?.duration ?? tagValue(e.tags, "duration"));
  const { width, height } = dims(pick?.dim ?? tagValue(e.tags, "dim"));
  const aspect = width && height ? width / height : undefined;
  const title = tagValue(e.tags, "title")?.trim().slice(0, 140);
  return {
    url,
    mime: pick?.m,
    title: title || undefined,
    thumb,
    duration: Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration < 86400 * 2 ? rawDuration : undefined,
    aspect,
    short: SHORT.has(e.kind ?? 0) || (aspect !== undefined && aspect < 0.9),
    blurhash: cleanBlurhash(pick?.blurhash),
  };
}

/** 動画の長さ（1:23・1:02:03） */
export function durationText(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** 本文から、写真・動画の投稿のカードと同じ写真・動画を除く（本文に URL も書くクライアントがあるので、2 回出さない） */
export function withoutKindMedia(blocks: Block[], e: { kind?: number; tags: string[][] }): Block[] {
  if (!isPictureKind(e.kind) && !isVideoKind(e.kind)) return blocks;
  const urls = new Set<string>();
  for (const m of readImetas(e.tags)) if (m.url) urls.add(m.url);
  const legacy = tagValue(e.tags, "url");
  if (legacy) urls.add(legacy);
  const out: Block[] = [];
  for (const b of blocks) {
    if (b.type === "video" && urls.has(b.url)) continue;
    if (b.type === "images") {
      const images = b.images.filter((i) => !urls.has(i.url));
      if (images.length > 0) out.push({ ...b, images });
      continue;
    }
    out.push(b);
  }
  return out;
}

/** 置き換え型の動画（34235・34236）は、同じ座標のいちばん新しいものだけを残す（返すのは残す id） */
export function latestAddressableIds(events: NDKEvent[]): Set<string> | null {
  let latest: Map<string, NDKEvent> | null = null;
  for (const e of events) {
    if (!ADDRESSABLE.has(e.kind ?? 0)) continue;
    latest ??= new Map();
    const key = `${e.kind}:${e.pubkey}:${e.tagValue("d") ?? ""}`;
    const prev = latest.get(key);
    if (!prev || (prev.created_at ?? 0) < (e.created_at ?? 0)) latest.set(key, e);
  }
  return latest ? new Set([...latest.values()].map((e) => e.id)) : null;
}

/** Kemuri（ストーリー）の写真（kind 20）・動画（kind 22）か。タイムライン・ショート動画・写真のタブには出さない */
const isKemuriMedia = (e: NDKEvent) => (isPictureKind(e.kind) || e.kind === 22) && isStoryEvent(e);

/** タイムラインに出すか：Kemuri（ストーリー）は出さない。置き換え型の動画は新しい版だけ */
export function mediaFeedFilter(events: NDKEvent[]): (e: NDKEvent) => boolean {
  const keep = latestAddressableIds(events);
  return (e) => {
    if (isKemuriMedia(e)) return false;
    if (keep && ADDRESSABLE.has(e.kind ?? 0) && !keep.has(e.id)) return false;
    return true;
  };
}

/** 一覧に、置き換え型の動画・写真の投稿があるか（なければ絞り込みを足さない） */
export const needsMediaFilter = (events: NDKEvent[]) => events.some((e) => e.kind === PICTURE_KIND || ADDRESSABLE.has(e.kind ?? 0) || isKemuriMedia(e));

/** 2 つの絞り込みを合わせる（どちらもなければ undefined） */
export function joinFilters<T>(a: ((e: T) => boolean) | undefined, b: ((e: T) => boolean) | undefined): ((e: T) => boolean) | undefined {
  if (!a) return b;
  if (!b) return a;
  return (e) => a(e) && b(e);
}

/** Kemuri（ストーリー）の写真を除く（なければ同じ配列を返す。描き直しを増やさないように） */
export function withoutStories(events: NDKEvent[]): NDKEvent[] {
  return events.some(isKemuriMedia) ? events.filter((e) => !isKemuriMedia(e)) : events;
}
