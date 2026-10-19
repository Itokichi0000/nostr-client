// ログイン中のアカウント。NDK のセッション（フォロー・プロフィールの購読）とは別に、
// 「ログイン済みか」を起動直後から同期的に判断するために持つ。
import { NDKNip46Signer } from "@nostr-dev-kit/ndk";
import { getActivePubkey, useNDKSessionSigners } from "@nostr-dev-kit/react";
import { create } from "zustand";

import { NDKBiometricKeySigner } from "./biometricSigner";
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

/** ログイン方式（4章）。署名者がなければ読み取り専用 */
export type SignerMode = "readonly" | "remote" | "local";

export function useSignerMode(): SignerMode {
  const pubkey = useAccount((s) => s.pubkey);
  const signer = useNDKSessionSigners().get(pubkey ?? "");
  if (!signer) return "readonly";
  if (signer instanceof NDKNip46Signer) return "remote";
  if (signer instanceof NDKBiometricKeySigner) return "local";
  return "local";
}

export function useCanSign(): boolean {
  return useSignerMode() !== "readonly";
}

export const SIGNER_LABEL: Record<SignerMode, string> = {
  readonly: "read-only",
  remote: "remote-signer",
  local: "keychain",
};
