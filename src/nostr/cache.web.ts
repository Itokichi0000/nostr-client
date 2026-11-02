import type NDK from "@nostr-dev-kit/ndk";
import type { NDKEvent } from "@nostr-dev-kit/ndk";

/** 偽の署名のイベントを端末のキャッシュから消す（cache.ts と同じ形。Web 版にはキャッシュがない） */
export type ForgetForged = { forgetForged?: (event: NDKEvent) => void };

/** 確かめの答えを覚える（cache.ts と同じ形。Web 版にはキャッシュがないので何もしない） */
export function noteVerdict(_event: NDKEvent, _verdict: Promise<boolean>) {}

/** Web 版（画面確認用）はキャッシュなし */
export function createCacheAdapter(_ndk: NDK) {
  return undefined;
}
