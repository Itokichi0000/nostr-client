import { NDKSessionExpoSecureStore } from "@nostr-dev-kit/mobile";
import type { NDKSessionStorageAdapter } from "@nostr-dev-kit/react";

/** ログイン情報は iOS Keychain（expo-secure-store）に保存する */
export const sessionStorage: NDKSessionStorageAdapter = new NDKSessionExpoSecureStore();
