// スタンプ帳.exe（Mac 版のレトロ表示のリアクションの選び方）を開いている投稿
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

export const useStampBook = create<{ event: NDKEvent | null }>()(() => ({ event: null }));

export function openStampBook(event: NDKEvent) {
  useStampBook.setState({ event });
}

export function closeStampBook() {
  useStampBook.setState({ event: null });
}
