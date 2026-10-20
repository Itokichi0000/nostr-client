// リレーの初期値。設定画面から追加・削除できる（src/lib/prefs.ts に保存）

/** 普段使い（本番）の初期リレー。日本語圏のリレーを多めにしている */
export const DEFAULT_RELAYS = [
  "wss://yabu.me",
  "wss://relay-jp.nostr.wirednet.jp",
  "wss://nos.lol",
  "wss://relay.damus.io",
];

/**
 * 開発用のテストリレー。`npm run dev-relay` で立ち上がるローカルリレーを指す。
 * 実機から使うときは .env に EXPO_PUBLIC_DEV_RELAY_URL=ws://<MacのIP>:7777 を書く。
 */
export const DEV_RELAY_URL = process.env.EXPO_PUBLIC_DEV_RELAY_URL ?? "ws://localhost:7777";

export type RelayMode = "public" | "dev";

/** 起動時のリレーモード。EXPO_PUBLIC_RELAY_MODE=dev で開発リレーだけに接続して起動する */
export const INITIAL_RELAY_MODE: RelayMode =
  process.env.EXPO_PUBLIC_RELAY_MODE === "dev" ? "dev" : "public";

/** リモート署名（NIP-46 nostrconnect://）でやり取りするリレー */
export const NIP46_RELAY = "wss://relay.nsec.app";

/** 日本語フィード（フェーズ5）で読む日本語圏のリレー */
export const JAPANESE_RELAYS = ["wss://yabu.me", "wss://relay-jp.nostr.wirednet.jp", "wss://r.kojira.io"];

/**
 * 全文検索（NIP-50）に対応したリレー。search.nos.today は日本語の検索にも対応している。
 * 開発モードでは開発リレーから取り、本文に言葉を含むものだけを出す
 */
export const SEARCH_RELAYS = ["wss://search.nos.today", "wss://relay.nostr.band"];
