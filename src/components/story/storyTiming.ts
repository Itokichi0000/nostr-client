// けむりを見せる長さと、先に読んでおく写真（Instagram と同じく、次の写真は見る前に読み込んでおく）
import { Image } from "expo-image";

import type { Story } from "@/nostr/stories";

/** 写真のけむりを見せる長さ */
const PHOTO_MS = 6000;
/** 文字だけのけむりは、文の長さに合わせて長く（読み終わる前に次へ行かないように） */
const TEXT_BASE_MS = 5000;
const TEXT_PER_CHAR_MS = 60;
const MAX_MS = 12000;
/** 紹介している投稿のカードがあるときに足す時間 */
const QUOTE_MS = 2500;

/** 動画の Kemuri：長さの分かるものはその長さ（60 秒まで）、分からないものは 15 秒 */
const VIDEO_FALLBACK_MS = 15_000;
const VIDEO_MAX_MS = 60_500;
/** ステッカー・置いた文字があるときに足す時間（読んで答える余裕） */
const LAYER_MS = 3000;

export function storyDuration(story: Story): number {
  if (story.video) {
    const d = story.video.duration;
    return d && d > 0 ? Math.min(VIDEO_MAX_MS, Math.max(2000, Math.round(d * 1000))) : VIDEO_FALLBACK_MS;
  }
  const layers = story.stickers?.length || story.texts?.length ? LAYER_MS : 0;
  if (story.image) return PHOTO_MS + layers;
  const chars = [...story.text].length;
  const base = TEXT_BASE_MS + chars * TEXT_PER_CHAR_MS + (story.quote ? QUOTE_MS : 0) + layers;
  return Math.min(MAX_MS + layers, base);
}

const prefetched = new Set<string>();

/** 写真を先に読んでおく（暗号化してある写真は、開くときに取ってくるので除く） */
export function prefetchStories(stories: (Story | undefined)[]) {
  const urls: string[] = [];
  for (const s of stories) {
    // 動画は表紙の絵だけを先に読む（動画そのものは見るときに）
    const url = s?.image && !s.image.key ? s.image.url : s?.video?.poster && !s.video.key ? s.video.poster : undefined;
    if (url && !prefetched.has(url)) {
      prefetched.add(url);
      urls.push(url);
    }
  }
  if (prefetched.size > 500) prefetched.clear();
  if (urls.length) Image.prefetch(urls, "disk").catch(() => {});
}
