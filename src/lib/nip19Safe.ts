// 他人が書いた値から nevent・naddr・note を作る（作れなければ null）。
// nostr-tools の nip19 は、16 進数でない id・書いた人や、長すぎる（5000 文字を超える）ものを渡すと投げる。
// 描いている途中で投げると、アプリ全体がエラーの画面になり、その投稿が見えているあいだ戻れなかった（2026-11-03 の点検）。
// 他人の投稿・タグから作るときは、nip19.*Encode を直に呼ばずにこれを使う
import { nip19 } from "@nostr-dev-kit/ndk";

export const HEX64 = /^[0-9a-f]{64}$/i;
export const isHex64 = (v: unknown): v is string => typeof v === "string" && HEX64.test(v);

/** id（と、あればリレーの手がかり・書いた人）から nevent。id が 64 桁の 16 進数でなければ null。手がかり・書いた人がおかしければ付けない */
export function safeNevent(id: string | undefined, relays?: (string | undefined)[], author?: string): string | null {
  if (!isHex64(id)) return null;
  const hints = (relays ?? []).filter((r): r is string => typeof r === "string" && r.length > 0 && r.length <= 200).slice(0, 3);
  try {
    return nip19.neventEncode({ id: id.toLowerCase(), relays: hints, author: isHex64(author) ? author.toLowerCase() : undefined });
  } catch {
    try {
      return nip19.neventEncode({ id: id.toLowerCase() });
    } catch {
      return null;
    }
  }
}

/** 座標から naddr。書いた人が 64 桁の 16 進数でない・kind がおかしい・d が長すぎるときは null */
export function safeNaddr(kind: number, pubkey: string | undefined, identifier: string): string | null {
  if (!Number.isInteger(kind) || kind < 0 || kind > 65535 || !isHex64(pubkey)) return null;
  try {
    return nip19.naddrEncode({ kind, pubkey: pubkey.toLowerCase(), identifier });
  } catch {
    return null;
  }
}

/** id から note（作れなければ null） */
export function safeNote(id: string | undefined): string | null {
  if (!isHex64(id)) return null;
  try {
    return nip19.noteEncode(id.toLowerCase());
  } catch {
    return null;
  }
}
