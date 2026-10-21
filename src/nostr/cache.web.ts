import type NDK from "@nostr-dev-kit/ndk";

/** Web 版（画面確認用）はキャッシュなし */
export function createCacheAdapter(_ndk: NDK) {
  return undefined;
}
