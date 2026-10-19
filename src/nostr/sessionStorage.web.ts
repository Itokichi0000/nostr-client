import { NDKSessionLocalStorage, type NDKSessionStorageAdapter } from "@nostr-dev-kit/react";

/** Web 版（画面確認用）は localStorage。読み取り専用ログインしか使わない */
export const sessionStorage: NDKSessionStorageAdapter = new NDKSessionLocalStorage();
