// ログイン中のアカウント。NDK のセッション（フォロー・プロフィールの購読）とは別に、
// 「ログイン済みか」を起動直後から同期的に判断するために持つ。
import { NDKNip46Signer } from "@nostr-dev-kit/ndk";
import { getActivePubkey, useNDKSessionSessions, useNDKSessionSigners, useNDKSessionSwitch } from "@nostr-dev-kit/react";
import { useCallback } from "react";
import { create } from "zustand";

import { sessionStorage } from "./sessionStorage";
import { resetStats } from "./stats";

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

/**
 * 使うアカウントを切り替える（null ならログイン画面へ）。NDK のセッション（フォロー・ミュートなど）を切り替え、
 * 人ごとに違う数（いいね済みなど）は数え直す。通知・DM・リストは Services が新しいアカウントで購読し直す
 */
export function useSwitchAccount() {
  const switchSession = useNDKSessionSwitch();
  return useCallback(
    (pubkey: string | null) => {
      resetStats();
      switchSession(pubkey);
      useAccount.getState().setPubkey(pubkey);
    },
    [switchSession],
  );
}

/** ログイン方式（4章）。署名者がなければ読み取り専用 */
export type SignerMode = "readonly" | "remote" | "local";

function modeOf(signer: unknown): SignerMode {
  if (!signer) return "readonly";
  if (signer instanceof NDKNip46Signer) return "remote";
  return "local";
}

export function useSignerMode(): SignerMode {
  const pubkey = useAccount((s) => s.pubkey);
  return modeOf(useNDKSessionSigners().get(pubkey ?? ""));
}

/** ログインしているアカウントすべて（いま使っているものが先頭）と、それぞれのログイン方式 */
export function useAccounts(): { pubkey: string; mode: SignerMode }[] {
  const me = useAccount((s) => s.pubkey);
  const sessions = useNDKSessionSessions();
  const signers = useNDKSessionSigners();
  const all = [...sessions.keys()];
  if (me && !all.includes(me)) all.unshift(me);
  return all
    .sort((a, b) => (a === me ? -1 : b === me ? 1 : 0))
    .map((pubkey) => ({ pubkey, mode: modeOf(signers.get(pubkey)) }));
}

export function useCanSign(): boolean {
  return useSignerMode() !== "readonly";
}

export const SIGNER_LABEL: Record<SignerMode, string> = {
  readonly: "read-only",
  remote: "remote-signer",
  local: "keychain",
};
