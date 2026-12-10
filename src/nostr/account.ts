// ログイン中のアカウント。NDK のセッション（フォロー・プロフィールの購読）とは別に、
// 「ログイン済みか」を起動直後から同期的に判断するために持つ。
import { NDKNip07Signer, NDKNip46Signer } from "@nostr-dev-kit/ndk";
import {
  getActivePubkey,
  loadSessionsFromStorage,
  useNDKSessionSessions,
  useNDKSessionSigners,
  useNDKSessionSwitch,
} from "@nostr-dev-kit/react";
import { useCallback } from "react";
import { Platform } from "react-native";
import { create } from "zustand";

import { isDesktop } from "@/lib/desktop";
import { bioName } from "@/lib/deviceWords";
import { NDKBiometricKeySigner } from "./biometricSigner";
import { NDKNip55Signer } from "./nip55";
import { sessionStorage, sessionStorageReady } from "./sessionStorage";
import { resetStats } from "./stats";
import { t } from "@/i18n";

type Account = {
  pubkey: string | null;
  setPubkey: (pubkey: string | null) => void;
};

function bootPubkey(): string | null {
  try {
    const active = getActivePubkey(sessionStorage);
    // 保存したログインの記録がない人は、ログインしていない扱いにする（ログイン済みに見えて何もできない状態を避ける）
    if (!active || !loadSessionsFromStorage(sessionStorage).some((s) => s.pubkey === active)) return null;
    return active;
  } catch {
    return null;
  }
}

export const useAccount = create<Account>()((set) => ({
  pubkey: bootPubkey(),
  setPubkey: (pubkey) => set({ pubkey }),
}));

/**
 * ログインの記録を読み終えたら解ける。Web 版は記録を暗号化して置くので、開き終えてから使うアカウントを決め直す
 * （app/_layout.tsx は、これを待ってから画面を出す）
 */
export const accountReady: Promise<void> = sessionStorageReady.then(() => {
  if (useAccount.getState().pubkey === null) useAccount.setState({ pubkey: bootPubkey() });
});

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

/** ログイン方式（4章）。署名者がなければ読み取り専用。extension は Web 版だけ（NIP-07 のブラウザ拡張） */
export type SignerMode = "readonly" | "remote" | "local" | "extension";

export function modeOf(signer: unknown): SignerMode {
  if (!signer) return "readonly";
  if (signer instanceof NDKNip46Signer) return "remote";
  if (signer instanceof NDKNip07Signer) return "extension";
  // Android の署名アプリ（NIP-55）も、署名アプリに頼むのでリモート署名として扱う
  if (signer instanceof NDKNip55Signer) return "remote";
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

// 読むたびにいまの言葉で返す（get にしているので、読み込みのときに t() を呼ばない）
export const SIGNER_LABEL: Record<SignerMode, string> = {
  get readonly() {
    return t("読み取り専用");
  },
  get remote() {
    return t("リモート署名");
  },
  // Web 版は、パスワードで暗号化して保存するか、このタブだけで使う
  get local() {
    return isDesktop() ? t("Mac に保存（Touch ID）") : Platform.OS === "web" ? t("秘密鍵") : t("アプリ内保存（{bio}）", { bio: t(bioName) });
  },
  get extension() {
    return t("ブラウザ拡張（NIP-07）");
  },
};

/** 秘密鍵でログインしているアカウントの署名者（ほかの方式なら null） */
export function useKeySigner(pubkey: string | null): NDKBiometricKeySigner | null {
  const signer = useNDKSessionSigners().get(pubkey ?? "");
  return signer instanceof NDKBiometricKeySigner ? signer : null;
}
