// 画面に出した投稿をメモリに覚えておく（返信・Zap の画面で、取り直さずに使うため）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useEvent } from "@nostr-dev-kit/react";

const MAX = 2000;
const cache = new Map<string, NDKEvent>();

export function remember(event: NDKEvent) {
  if (cache.has(event.id)) return;
  cache.set(event.id, event);
  if (cache.size > MAX) cache.delete(cache.keys().next().value as string);
}

/** id の投稿。メモリになければリレーとキャッシュから取る（未取得は undefined、見つからなければ null） */
export function useNote(id: string | undefined | null): NDKEvent | null | undefined {
  const known = id ? cache.get(id) : undefined;
  const fetched = useEvent(id && !known ? id : false);
  return known ?? fetched;
}
