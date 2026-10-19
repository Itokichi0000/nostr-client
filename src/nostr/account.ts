// ログイン中のアカウント。NDK のセッション（フォロー・プロフィールの購読）とは別に、
// 「ログイン済みか」を起動直後から同期的に判断するために持つ。
import { getActivePubkey } from "@nostr-dev-kit/react";
import { create } from "zustand";

import { sessionStorage } from "./sessionStorage";

type Account = {
  pubkey: string | null;
  setPubkey: (pubkey: string | null) => void;
};

function bootPubkey(): string | null {
  try {
    return getActivePubkey(sessionStorage) ?? null;
  } catch {
    return null;
  }
}

export const useAccount = create<Account>()((set) => ({
  pubkey: bootPubkey(),
  setPubkey: (pubkey) => set({ pubkey }),
}));
