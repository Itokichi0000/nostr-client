// NDK のセッション（@nostr-dev-kit/react）の見張り。中身は useNDKSessionMonitor と同じで、
// 「保存したログインを読み込む」のを、このページ（アプリ）が動いているあいだに 1 回だけにしたもの。
//
// 元の useNDKSessionMonitor は、読み込んだかどうかを部品の中（useRef）に持つ。expo-router は、ログイン・ログアウトで
// Stack.Protected の出し分けが変わると、いちばん上の _layout ごと作り直すことがあり（2026-12-10、expo-router 57.0.32 で確かめた）、
// そのたびに保存したログインを読み直して、いま使っている署名者を置き換えていた：
//   - 保存しない鍵（このタブだけ）でログインした直後に読み取り専用に戻る（署名者が消え、足あと・既読・投稿が送れない）
//   - 保存した鍵は、開いたばかりの署名者が、まだ開いていない作り直しのものに替わる（すぐまたパスワード・Face ID を聞く）
//   - リモート署名は、つながった接続の横に、もう 1 つ接続を作る
// 作り直されても読み直さないよう、読み込んだかどうか・保存した記録の印は、このファイルに持つ
import { ndkSignerFromPayload } from "@nostr-dev-kit/ndk";
import {
  addOrUpdateStoredSession,
  clearActivePubkey,
  getActivePubkey,
  loadSessionsFromStorage,
  removeStoredSession,
  storeActivePubkey,
  useNDK,
  useNDKCurrentUser,
  useNDKSessionLogin,
  useNDKSessionSessions,
  useNDKSessionSigners,
  useNDKSessionStart,
  useNDKSessionStop,
  type NDKSessionStorageAdapter,
  type SessionStartOptions,
} from "@nostr-dev-kit/react";
import { useEffect, useState } from "react";

/** 保存したログインを読み込んだか（idle → running → done）。ページ（アプリ）が動いているあいだ持つ */
let phase: "idle" | "running" | "done" = "idle";
/** 保存した記録があるか（公開鍵 → 署名者の記録まで保存したか） */
const storedKeys = new Map<string, boolean>();
/** 見張りが知っている、いま使っているアカウント（切り替わったらセッションを止めて始め直す） */
let currentActive: string | undefined;
/** 前に見たセッションの一覧（消えたものを保存した記録からも消す） */
let prevSessions = new Set<string>();

export function useSessionMonitor(sessionStorage: NDKSessionStorageAdapter, opts: SessionStartOptions = {}): null {
  const { ndk } = useNDK();
  const login = useNDKSessionLogin();
  const currentUser = useNDKCurrentUser();
  const signers = useNDKSessionSigners();
  const sessions = useNDKSessionSessions();
  const startSession = useNDKSessionStart();
  const stopSession = useNDKSessionStop();
  // 元の見張りと同じく、作った（作り直された）ときのアカウントを「いま使っている」として持つ（知らないときだけ）
  const [mountActive] = useState(() => currentUser?.pubkey);
  useEffect(() => {
    currentActive ??= mountActive;
  }, [mountActive]);

  useEffect(() => {
    if (phase !== "idle" || !ndk) return;
    phase = "running";
    const storedActive = getActivePubkey(sessionStorage);
    void (async () => {
      try {
        for (const { pubkey, signerPayload } of loadSessionsFromStorage(sessionStorage)) {
          try {
            const user = ndk.getUser({ pubkey });
            let signer;
            if (signerPayload) {
              signer = await ndkSignerFromPayload(signerPayload, ndk);
              if (signer) storedKeys.set(pubkey, true);
              else console.warn(`[NDK] Failed to deserialize signer for ${pubkey}, session will be read-only.`);
            } else {
              storedKeys.set(pubkey, false);
            }
            await login(signer ?? user, pubkey === storedActive);
          } catch (e) {
            console.error(`[NDK] Failed to process stored session for pubkey ${pubkey}:`, e);
          }
        }
      } catch (e) {
        console.error("[NDK] Error initializing sessions from storage:", e);
      } finally {
        if (storedActive) startSession(storedActive, opts);
        phase = "done";
      }
    })();
    // 読み込みは 1 回だけ（opts・login などが変わっても読み直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ndk, sessionStorage]);

  // 新しく足した署名者・セッションを保存する（署名者が保存しない形なら、公開鍵だけ）
  useEffect(() => {
    if (!ndk || phase !== "done") return;
    void (async () => {
      for (const [pubkey, signer] of signers) {
        if (storedKeys.get(pubkey)) continue;
        const payload = signer.toPayload();
        if (payload) {
          await addOrUpdateStoredSession(sessionStorage, pubkey, payload);
          storedKeys.set(pubkey, true);
        }
      }
      for (const pubkey of sessions.keys()) {
        if (storedKeys.has(pubkey)) continue;
        await addOrUpdateStoredSession(sessionStorage, pubkey);
        storedKeys.set(pubkey, true);
      }
    })();
  }, [sessions, signers, ndk, sessionStorage]);

  // 使うアカウントが替わったら、前のセッションを止めて、新しいアカウントのセッションを始める
  const activePubkey = currentUser?.pubkey;
  useEffect(() => {
    if (!ndk || phase !== "done" || activePubkey === currentActive) return;
    void (async () => {
      if (activePubkey) {
        try {
          if (currentActive !== activePubkey) {
            if (currentActive) await stopSession(currentActive);
            currentActive = activePubkey;
          }
          storeActivePubkey(sessionStorage, activePubkey);
          await startSession(activePubkey, opts);
        } catch (e) {
          console.error(`Failed to start session for active pubkey ${activePubkey}:`, e);
        }
      } else {
        await clearActivePubkey(sessionStorage);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePubkey, ndk, sessionStorage]);

  // 消えたセッション（ログアウト）は、保存した記録からも消す
  useEffect(() => {
    for (const pubkey of prevSessions) {
      if (!sessions.has(pubkey)) removeStoredSession(sessionStorage, pubkey);
    }
    prevSessions = new Set(sessions.keys());
  }, [sessions, sessionStorage]);

  return null;
}
