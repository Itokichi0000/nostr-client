// アプリの設定（テーマ・ブラウン管効果・効果音・リレー・ミュート・通知）。端末内にだけ保存する。
// 秘密鍵や NWC 接続文字列はここに入れない（expo-secure-store 側）。
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { DEFAULT_RELAYS, INITIAL_RELAY_MODE, LEGACY_DEFAULT_RELAYS, type RelayMode } from "@/config/relays";
import type { ThemeMode } from "@/theme/themes";
import { kv } from "./kv";

export type RetroTitle = "noroshi" | "classic";
export type PhotoSource = "follow" | "global" | "pictures" | "videos";
/** レトロ表示で選べるデスクトップの色（青緑・夜・いまの薄紫） */
export const RETRO_DESKS = ["#008080", "#3a2f5c", "#f1eef5"] as const;
/** 見終わったストーリーを覚えておく数 */
const SEEN_STORIES_MAX = 500;

export type NotifyType = "reaction" | "reply" | "mention" | "repost" | "zap" | "dm";
/** キーワード通知の言葉の上限（検索リレーに言葉ごとに聞くので、増やしすぎない） */
export const MAX_ALERT_WORDS = 10;
export const NOTIFY_TYPES: NotifyType[] = ["reaction", "reply", "mention", "repost", "zap", "dm"];

type Prefs = {
  /** 見た目：端末に合わせる・ライト・ダーク */
  themeMode: ThemeMode;
  sound: boolean;
  relayMode: RelayMode;
  relays: string[];
  /** 自分のリレー一覧（NIP-65）があればそれを使う（nostter と同じ）。オフならいつも relays を使う */
  useNip65Relays: boolean;
  setUseNip65Relays: (on: boolean) => void;
  /** フェーズ5：本文にこの言葉を含む投稿を隠す */
  mutedWords: string[];
  /** キーワード通知：この言葉を含む投稿が上がったら「通知」に出す（だれの投稿でも） */
  alertWords: string[];
  addAlertWord: (word: string) => void;
  removeAlertWord: (word: string) => void;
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
  /** 投稿のリンクのプレビューを出す（ページを取りに行くので、相手のサイトにアクセスが残る） */
  linkPreviews: boolean;
  setLinkPreviews: (on: boolean) => void;
  /** 「リレー」フィードで読むリレー（そのリレーに届いた投稿をすべて流す） */
  globalRelay: string;
  setGlobalRelay: (url: string) => void;
  /** 最近使った絵文字（新しい順。カスタム絵文字は画像の URL つき、のろしスタンプは URL なし） */
  recentEmojis: { label: string; url?: string }[];
  pushRecentEmoji: (e: { label: string; url?: string }) => void;
  /** 画像・動画を置く Blossom サーバー */
  mediaServer: string;
  setMediaServer: (url: string) => void;
  /** フォローのタイムラインに返信も出す */
  showReplies: boolean;
  setShowReplies: (on: boolean) => void;
  /** Zap を受け取ったら、ホームの空に花火を上げる */
  zapFireworks: boolean;
  setZapFireworks: (on: boolean) => void;
  /** ビットコインの新しいブロックが掘られたら、ホームの空に流れ星を流す（mempool.space に接続する） */
  blockMeteors: boolean;
  setBlockMeteors: (on: boolean) => void;
  /** ♥ ボタン 1 回で送るリアクション（+ は ❤️。のろしスタンプ・カスタム絵文字は :shortcode: と画像） */
  quickReaction: { label: string; url?: string };
  setQuickReaction: (r: { label: string; url?: string }) => void;
  /** Mac 版：昔の Windows 風の見た目（投稿を窓で見せる）。Mac 版でだけ効く */
  retro: boolean;
  setRetro: (on: boolean) => void;
  /** Mac 版のレトロ表示：タイトルバーの色（のろし色・クラシック） */
  retroTitle: RetroTitle;
  setRetroTitle: (t: RetroTitle) => void;
  /** Mac 版のレトロ表示：デスクトップ（背景）の色 */
  retroDesk: string;
  setRetroDesk: (c: string) => void;
  /** 写真の画面：どこから集めるか */
  photoSource: PhotoSource;
  setPhotoSource: (s: PhotoSource) => void;
  /** ストーリーで見終わった投稿の id（新しい順、上限あり） */
  seenStories: string[];
  markStorySeen: (id: string) => void;
  /** アプリ内保存の鍵：Face ID はアプリを開いたときに 1 回だけ（オフなら署名のたびに確かめる） */
  unlockOnce: boolean;
  setUnlockOnce: (on: boolean) => void;
  setThemeMode: (mode: ThemeMode) => void;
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
      themeMode: "system",
      sound: true,
      relayMode: INITIAL_RELAY_MODE,
      relays: DEFAULT_RELAYS,
      useNip65Relays: true,
      setUseNip65Relays: (useNip65Relays) => set({ useNip65Relays }),
      mutedWords: [],
      mutedPubkeys: [],
      alertWords: [],
      addAlertWord: (word) =>
        set((s) => {
          const w = word.trim();
          return !w || s.alertWords.some((x) => x.toLowerCase() === w.toLowerCase())
            ? s
            : { alertWords: [...s.alertWords, w].slice(0, MAX_ALERT_WORDS) };
        }),
      removeAlertWord: (word) => set((s) => ({ alertWords: s.alertWords.filter((w) => w !== word) })),
      notify: { reaction: true, reply: true, mention: true, repost: true, zap: true, dm: true },
      lastFeed: "follow",
      setLastFeed: (lastFeed) => set({ lastFeed }),
      zapAmount: 21,
      setZapAmount: (zapAmount) => set({ zapAmount }),
      linkPreviews: true,
      setLinkPreviews: (linkPreviews) => set({ linkPreviews }),
      globalRelay: "wss://yabu.me",
      setGlobalRelay: (globalRelay) => set({ globalRelay }),
      recentEmojis: [],
      pushRecentEmoji: (e) =>
        set((s) => ({ recentEmojis: [e, ...s.recentEmojis.filter((x) => x.label !== e.label)].slice(0, 14) })),
      mediaServer: "https://blossom.band",
      setMediaServer: (mediaServer) => set({ mediaServer }),
      showReplies: true,
      setShowReplies: (showReplies) => set({ showReplies }),
      zapFireworks: true,
      setZapFireworks: (zapFireworks) => set({ zapFireworks }),
      blockMeteors: true,
      setBlockMeteors: (blockMeteors) => set({ blockMeteors }),
      quickReaction: { label: "+" },
      setQuickReaction: (quickReaction) => set({ quickReaction }),
      retro: true,
      setRetro: (retro) => set({ retro }),
      retroTitle: "noroshi",
      setRetroTitle: (retroTitle) => set({ retroTitle }),
      retroDesk: RETRO_DESKS[0],
      setRetroDesk: (retroDesk) => set({ retroDesk }),
      photoSource: "follow",
      setPhotoSource: (photoSource) => set({ photoSource }),
      seenStories: [],
      markStorySeen: (id) =>
        set((s) => (s.seenStories.includes(id) ? s : { seenStories: [id, ...s.seenStories].slice(0, SEEN_STORIES_MAX) })),
      unlockOnce: true,
      setUnlockOnce: (unlockOnce) => set({ unlockOnce }),
      setThemeMode: (themeMode) => set({ themeMode }),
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
        // Sats-OS の頃の 6 テーマ（themeId）は使わない
        delete (p as Record<string, unknown>).themeId;
        return { ...current, ...p, notify: { ...current.notify, ...(p.notify ?? {}) } };
      },
    },
  ),
);
