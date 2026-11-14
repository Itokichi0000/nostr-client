// 保存したログイン（署名者）が、起動したあと本当に使える状態かを見る。
// NDK のセッションは、保存した署名者を作り直せなかったとき、何も知らせずに読み取り専用にする
// （投稿・プロフィールの編集などのボタンが出なくなり、なぜかわからなかった。2026-10-24 本人の報告、iPhone）。
// そのときは作り直しをもう一度試し、だめならわけを画面に出して、ログインし直してもらう
import { ndkSignerFromPayload } from "@nostr-dev-kit/ndk";
import { loadSessionsFromStorage, useNDKSessionLogin, useNDKSessionSigners } from "@nostr-dev-kit/react";
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { create } from "zustand";

import { useAccount } from "./account";
import { ndk } from "./ndk";
import { sessionStorage } from "./sessionStorage";
import { t } from "@/i18n";

/** 署名できるログインのしかた（画面の説明に使う。読み込みのときに決まる文なので、使うところで t(SIGNING_LOGINS) として訳す） */
export const SIGNING_LOGINS =
  // i18n-ignore
  Platform.OS === "web" ? "ブラウザ拡張・秘密鍵・リモート署名（Clave など）" : "秘密鍵（Face ID で保存）かリモート署名（Clave など）";

export type SignerHealth =
  /** 署名できる */
  | { state: "ok" }
  /** npub だけでログインしている（はじめから読み取り専用） */
  | { state: "readonly" }
  /** 署名方式でログインしたのに、署名者を作り直せていない */
  | { state: "lost"; kind: string; error?: string; retrying: boolean };

const kindLabel = (type: string) =>
  type === "nip46" ? t("リモート署名（Clave など）") : type === "sats-os-biometric" ? t("アプリ内保存（Face ID）") : type === "nip07" ? t("ブラウザ拡張") : type;

const useRecovery = create<{ tried: Record<string, string | null>; retrying: string | null; nonce: number }>()(() => ({
  tried: {},
  retrying: null,
  nonce: 0,
}));

function storedPayload(pubkey: string | null): string | undefined {
  if (!pubkey) return undefined;
  try {
    return loadSessionsFromStorage(sessionStorage).find((s) => s.pubkey === pubkey)?.signerPayload;
  } catch {
    return undefined;
  }
}

function payloadType(payload: string | undefined): string {
  try {
    return (JSON.parse(payload ?? "") as { type?: string }).type ?? "";
  } catch {
    return "";
  }
}

/** もう一度、保存した署名者を作り直す（設定の「もう一度」からも呼ぶ） */
export function retrySignerRestore() {
  useRecovery.setState((s) => ({ nonce: s.nonce + 1, tried: {} }));
}

/** いまのアカウントの署名者の状態。作り直せていなければ、起動から 4 秒待ってから 1 回作り直しを試す */
export function useSignerHealth(): SignerHealth {
  const me = useAccount((s) => s.pubkey);
  const signer = useNDKSessionSigners().get(me ?? "");
  const login = useNDKSessionLogin();
  const tried = useRecovery((s) => (me ? s.tried[me] : undefined));
  const retrying = useRecovery((s) => s.retrying === me);
  const nonce = useRecovery((s) => s.nonce);
  // 起動直後は NDK がまだ作り直している途中なので、少し待ってから「作り直せていない」とみなす
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), 4000);
    return () => clearTimeout(t);
  }, [me]);
  const payload = signer ? undefined : storedPayload(me);
  const lost = !!me && !signer && !!payload && waited;

  useEffect(() => {
    if (!lost || !me || !payload || tried !== undefined) return;
    useRecovery.setState({ retrying: me });
    void (async () => {
      let error: string | null = null;
      try {
        const restored = await ndkSignerFromPayload(payload, ndk);
        if (!restored) throw new Error(t("保存した記録を読めませんでした"));
        await login(restored, true);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      useRecovery.setState((s) => ({ retrying: null, tried: { ...s.tried, [me]: error } }));
    })();
  }, [lost, me, payload, tried, login, nonce]);

  if (!me || signer) return { state: "ok" };
  if (!payload) return { state: "readonly" };
  if (!waited) return { state: "ok" };
  return { state: "lost", kind: kindLabel(payloadType(payload)), error: tried ?? undefined, retrying };
}
