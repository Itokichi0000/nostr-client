// 本文に貼った・打った npub1…・nprofile1…・note1…・nevent1…・naddr1…（頭に nostr: がないもの）を、
// NIP-27 の形（nostr:npub1…）にする。こうしておくと、署名のときに NDK が人には p タグ（相手に通知が届く）、
// 投稿・記事には q タグを付ける（NDK は @ か nostr: が頭にあるものしか見ない）。
// Amethyst の NewMessageTagger と同じ考え方。正しく読めない（チェックサムの合わない）ものは触らない
import { nip19 } from "@nostr-dev-kit/ndk";

const KINDS = new Set(["npub", "nprofile", "note", "nevent", "naddr"]);

/**
 * 前の文字：行頭か、英数字・URL に使う記号（: / @ ? = & . _ ~ % + - #）でない文字（空白・かっこ・日本語の文字など）。
 * こうして、URL の中（https://njump.me/npub1…）・nostr: のあと・メールのような x@npub1… は触らない。
 * 頭の @ は外す（@npub1… → nostr:npub1…）。長さには上限（nprofile・naddr はリレーの URL を含むので長め）
 */
const REF = /(^|[^0-9a-z:/@?=&._~%+#-])(@?)((?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]{6,1500})(?![02-9ac-hj-np-z])/gi;

/** 1 つの参照が正しく読めるか（読めたら小文字の形） */
function validRef(ref: string): string | null {
  // bech32 は大文字だけ・小文字だけのどちらか。混ざったものは読まない
  if (ref !== ref.toLowerCase() && ref !== ref.toUpperCase()) return null;
  const lower = ref.toLowerCase();
  try {
    return KINDS.has(nip19.decode(lower).type) ? lower : null;
  } catch {
    return null;
  }
}

/** 本文の nostr: のない参照に nostr: を付ける（読めないものはそのまま） */
export function normalizeRefs(content: string): string {
  return content.replace(REF, (whole, pre: string, _at: string, ref: string) => {
    const ok = validRef(ref);
    return ok ? `${pre}nostr:${ok}` : whole;
  });
}
