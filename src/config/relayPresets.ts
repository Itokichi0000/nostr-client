// リレーのおすすめの組（設定 → リレー →「おすすめの組」）。押すと、このアプリのリレー（prefs.relays）をその組に入れ替える。
// 自分のリレー一覧（NIP-65）は変えない（公開もしない）。名前・説明は日本語のまま持ち、出すところで t() を通す
import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";

import { DEFAULT_RELAYS, JAPANESE_RELAYS } from "./relays";

export type RelayPreset = {
  id: "japan" | "global" | "both" | "light";
  /** 名前（出すときに t() を通す） */
  name: string;
  /** ひとことの説明（出すときに t() を通す） */
  desc: string;
  relays: string[];
};

/** 訳す文の印（ここでは訳さず、出すところで t() を通す。英語の訳は src/i18n/en/settings.ts） */
const tr = (ja: string) => ja;

/** 世界でよく使われている大きなリレー */
const GLOBAL_BIG = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net"];

export const RELAY_PRESETS: RelayPreset[] = [
  { id: "japan", name: tr("日本向け"), desc: tr("日本語の投稿が多いリレーと、大きなリレー（初期値）"), relays: DEFAULT_RELAYS },
  {
    id: "global",
    name: tr("世界向け（英語）"),
    desc: tr("世界でよく使われている、英語の投稿が多いリレー"),
    relays: [...GLOBAL_BIG, "wss://relay.snort.social", "wss://offchain.pub", "wss://nostr.mom"],
  },
  { id: "both", name: tr("日本と世界"), desc: tr("日本語圏のリレーと、世界の大きなリレーの両方"), relays: [...JAPANESE_RELAYS, ...GLOBAL_BIG] },
  { id: "light", name: tr("少なく軽く"), desc: tr("大きなリレー 3 つだけ。通信と電池を節約します"), relays: ["wss://nos.lol", "wss://relay.damus.io", "wss://relay.primal.net"] },
];

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};

/** いまのリレーがこの組と同じか（並びは見ない） */
export function isSamePreset(current: string[], preset: RelayPreset): boolean {
  const a = new Set(current.map(norm));
  const b = new Set(preset.relays.map(norm));
  return a.size === b.size && [...a].every((u) => b.has(u));
}
