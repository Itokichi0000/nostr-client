// リレーの初期値は nostter（日本語の場合）と同じにしている。設定画面から追加・削除できる（src/lib/prefs.ts に保存）。
// ログインした人が自分のリレー一覧（NIP-65 kind 10002）を公開していれば、nostter と同じくそちらを使う（src/nostr/userRelays.ts）

/** 自分のリレー一覧がないときに使う初期リレー（nostter の defaultRelays ＋ 日本語の localizedRelays） */
export const DEFAULT_RELAYS = [
  "wss://nos.lol",
  "wss://relay.damus.io",
  "wss://relay-jp.nostr.wirednet.jp",
  "wss://yabu.me",
  "wss://r.kojira.io",
  "wss://nrelay-jp.c-stellar.net",
];

/** 以前の初期値（保存済みの設定がこれのままなら、新しい初期値に置き換える） */
export const LEGACY_DEFAULT_RELAYS = [
  "wss://yabu.me",
  "wss://relay-jp.nostr.wirednet.jp",
  "wss://nos.lol",
  "wss://relay.damus.io",
];

/** 人のリレー一覧（kind 10002）やプロフィールを探すリレー（nostter の metadataRelays） */
export const METADATA_RELAYS = process.env.EXPO_PUBLIC_METADATA_RELAYS
  ? // 長く動かす確認（scripts/soak-outbox.mjs）で、公開リレーと同じ動き（アウトボックス）をテスト用リレーで作るときだけ使う
    process.env.EXPO_PUBLIC_METADATA_RELAYS.split(",")
  : ["wss://purplepag.es", "wss://user.kindpag.es", "wss://directory.yabu.me"];

/**
 * 開発用のテストリレー。`npm run dev-relay` で立ち上がるローカルリレーを指す。
 * 実機から使うときは .env に EXPO_PUBLIC_DEV_RELAY_URL=ws://<MacのIP>:7777 を書く。
 */
export const DEV_RELAY_URL = process.env.EXPO_PUBLIC_DEV_RELAY_URL ?? "ws://localhost:7777";

export type RelayMode = "public" | "dev";

/** 起動時のリレーモード。EXPO_PUBLIC_RELAY_MODE=dev で開発リレーだけに接続して起動する */
export const INITIAL_RELAY_MODE: RelayMode =
  process.env.EXPO_PUBLIC_RELAY_MODE === "dev" ? "dev" : "public";

/**
 * リモート署名（NIP-46 nostrconnect://）でやり取りするリレー。署名アプリはどれか 1 つに届けばよいので 2 つ書く
 * （relay.nsec.app は NIP-46 のためのリレー。nos.lol は Amber・Clave などがよく使う）
 */
export const NIP46_RELAYS = ["wss://relay.nsec.app", "wss://nos.lol"];

/**
 * おすすめの DM 用リレー（kind 10050 の初期値）。NIP-17 は 1〜3 個を勧めている。
 * auth.nostr1.com は認証（NIP-42）した宛先本人にだけ封筒を渡す DM 向けのリレー、relay.0xchat.com は DM のアプリ 0xchat のリレー、
 * nos.lol は大きくて安定したリレー（どれも無料で、だれからの封筒も受け取る）
 */
export const RECOMMENDED_DM_RELAYS = ["wss://auth.nostr1.com", "wss://relay.0xchat.com", "wss://nos.lol"];

/** 日本語フィード（フェーズ5）で読む日本語圏のリレー */
export const JAPANESE_RELAYS = [
  "wss://yabu.me",
  "wss://relay-jp.nostr.wirednet.jp",
  "wss://r.kojira.io",
  "wss://nrelay-jp.c-stellar.net",
];

/** 英語・グローバル・ほかの言葉のフィードで読む、世界の大きなリレー */
export const GLOBAL_RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.primal.net",
  "wss://relay.snort.social",
  "wss://offchain.pub",
  "wss://nostr.mom",
];

/**
 * 全文検索（NIP-50）に対応したリレー。search.nos.today は日本語の検索にも対応している。
 * 開発モードでは開発リレーから取り、本文に言葉を含むものだけを出す
 */
export const SEARCH_RELAYS = ["wss://search.nos.today", "wss://nostr.wine"];
