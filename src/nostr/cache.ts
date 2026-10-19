import type NDK from "@nostr-dev-kit/ndk";
import { NDKCacheAdapterSqlite } from "@nostr-dev-kit/mobile";

/** NDK Mobile の SQLite キャッシュ。起動直後から前回のタイムラインやプロフィールを表示できる */
export function createCacheAdapter(ndk: NDK) {
  const cache = new NDKCacheAdapterSqlite("sats-os-nostr", ndk);
  cache.initialize();
  return cache;
}
