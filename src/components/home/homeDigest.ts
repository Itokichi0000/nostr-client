// ホームの「フォロー」に読み込んだ投稿。広い画面の右の列（話題・よく見るタグ）が、新しく購読せずにこれを使う
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

export const useHomeDigest = create<{ events: NDKEvent[] }>()(() => ({ events: [] }));
