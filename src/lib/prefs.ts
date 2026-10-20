// アプリの設定（テーマ・ブラウン管効果・効果音・リレー・ミュート・通知）。端末内にだけ保存する。
// 秘密鍵や NWC 接続文字列はここに入れない（expo-secure-store 側）。
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { DEFAULT_RELAYS, INITIAL_RELAY_MODE, LEGACY_DEFAULT_RELAYS, type RelayMode } from "@/config/relays";
import type { ThemeId } from "@/theme/themes";
import { kv } from "./kv";

export type NotifyType = "reaction" | "reply" | "mention" | "repost" | "zap" | "dm";
export const NOTIFY_TYPES: NotifyType[] = ["reaction", "reply", "mention", "repost", "zap", "dm"];

type Prefs = {
  themeId: ThemeId;
  crt: boolean;
  sound: boolean;
  relayMode: RelayMode;
  relays: string[];
  /** 自分のリレー一覧（NIP-65）があればそれを使う（nostter と同じ）。オフならいつも relays を使う */
  useNip65Relays: boolean;
  setUseNip65Relays: (on: boolean) => void;
  /** フェーズ5：本文にこの言葉を含む投稿を隠す */
  mutedWords: string[];
  /** フェーズ5：この人の投稿を隠す（端末内だけのミュート） */
  mutedPubkeys: string[];
  /** プッシュ通知の種類ごとのオン・オフ */
  notify: Record<NotifyType, boolean>;
  /** 最後に見ていたフィード（follow / topic / japanese / list:…） */
  lastFeed: string;
  setLastFeed: (id: string) => void;
  /** Zap の画面で最初に選ばれている金額。⚡ の長押しではこの金額をすぐ送る */
  zapAmount: number;
  setZapAmount: (sats: number) => void;
  /** 投稿の本文・自己紹介・DM を、ドットフォントではなく端末の標準フォントで表示する（長い日本語が読みやすい） */
  readableFont: boolean;
  setReadableFont: (on: boolean) => void;
  /** 投稿のリンクのプレビューを出す（ページを取りに行くので、相手のサイトにアクセスが残る） */
  linkPreviews: boolean;
  setLinkPreviews: (on: boolean) => void;
  /** 「リレー」フィードで読むリレー（そのリレーに届いた投稿をすべて流す） */
  globalRelay: string;
  setGlobalRelay: (url: string) => void;
  /** 画像・動画を置く Blossom サーバー */
  mediaServer: string;
  setMediaServer: (url: string) => void;
  /** フォローのタイムラインに返信も出す */
  showReplies: boolean;
  setShowReplies: (on: boolean) => void;
  /** 画面の切り替えを iOS 標準の動き（横にすべる・左端からスワイプで戻る）にする。オフならコマ送り */
  nativeTransitions: boolean;
  setNativeTransitions: (on: boolean) => void;
  setTheme: (id: ThemeId) => void;
  setCrt: (on: boolean) => void;
  setSound: (on: boolean) => void;
  setRelayMode: (mode: RelayMode) => void;
  addRelay: (url: string) => void;
  removeRelay: (url: string) => void;
  resetRelays: () => void;
  addMutedWord: (word: string) => void;
  removeMutedWord: (word: string) => void;
  toggleMutedPubkey: (pubkey: string) => void;
  setNotify: (type: NotifyType, on: boolean) => void;
};

export const usePrefs = create<Prefs>()(
  persist(
    (set) => ({
      themeId: "genesis",
      crt: true,
      sound: true,
      relayMode: INITIAL_RELAY_MODE,
      relays: DEFAULT_RELAYS,
      useNip65Relays: true,
      setUseNip65Relays: (useNip65Relays) => set({ useNip65Relays }),
      mutedWords: [],
      mutedPubkeys: [],
      notify: { reaction: true, reply: true, mention: true, repost: true, zap: true, dm: true },
      lastFeed: "follow",
      setLastFeed: (lastFeed) => set({ lastFeed }),
      zapAmount: 21,
      setZapAmount: (zapAmount) => set({ zapAmount }),
      readableFont: true,
      setReadableFont: (readableFont) => set({ readableFont }),
      linkPreviews: true,
      setLinkPreviews: (linkPreviews) => set({ linkPreviews }),
      globalRelay: "wss://yabu.me",
      setGlobalRelay: (globalRelay) => set({ globalRelay }),
      mediaServer: "https://blossom.band",
      setMediaServer: (mediaServer) => set({ mediaServer }),
      showReplies: true,
      setShowReplies: (showReplies) => set({ showReplies }),
      nativeTransitions: false,
      setNativeTransitions: (nativeTransitions) => set({ nativeTransitions }),
      setTheme: (themeId) => set({ themeId }),
      setCrt: (crt) => set({ crt }),
      setSound: (sound) => set({ sound }),
      setRelayMode: (relayMode) => set({ relayMode }),
      addRelay: (url) => set((s) => (s.relays.includes(url) ? s : { relays: [...s.relays, url] })),
      removeRelay: (url) => set((s) => ({ relays: s.relays.filter((r) => r !== url) })),
      resetRelays: () => set({ relays: DEFAULT_RELAYS }),
      addMutedWord: (word) =>
        set((s) => {
          const w = word.trim();
          return !w || s.mutedWords.includes(w) ? s : { mutedWords: [...s.mutedWords, w] };
        }),
      removeMutedWord: (word) => set((s) => ({ mutedWords: s.mutedWords.filter((w) => w !== word) })),
      toggleMutedPubkey: (pubkey) =>
        set((s) => ({
          mutedPubkeys: s.mutedPubkeys.includes(pubkey)
            ? s.mutedPubkeys.filter((p) => p !== pubkey)
            : [...s.mutedPubkeys, pubkey],
        })),
      setNotify: (type, on) => set((s) => ({ notify: { ...s.notify, [type]: on } })),
    }),
    {
      name: "sats-os-nostr.prefs",
      // 同期ストレージなので起動直後から値が読める（テーマのちらつき防止、NDK の初期化に使う）
      storage: createJSONStorage(() => kv),
      version: 1,
      // 古い保存データに新しい項目の初期値を足す
      merge: (persisted, current) => {
        const p = { ...((persisted ?? {}) as Partial<Prefs>) };
        // 以前の初期値のままなら、新しい初期値（nostter と同じ）にそろえる
        const same = (a: string[], b: string[]) => a.length === b.length && a.every((u) => b.includes(u));
        if (p.relays && same(p.relays, LEGACY_DEFAULT_RELAYS)) p.relays = DEFAULT_RELAYS;
        if (p.mediaServer === "https://blossom.primal.net") p.mediaServer = current.mediaServer;
        return { ...current, ...p, notify: { ...current.notify, ...(p.notify ?? {}) } };
      },
    },
  ),
);
