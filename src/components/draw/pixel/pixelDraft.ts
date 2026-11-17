// 描きかけのドット絵を、端末に残す（誤って閉じても、次に開くと続きから描ける）。アカウントごとに 1 枚。リレーには出さない。
// ログアウト・アカウントを外すときに消す（nostr/forgetAccount.ts）
import { kv } from "@/lib/kv";
import { decodePixelDraft, encodePixelDraft, isBlank, type PixelDraft } from "./pixelArt";

const keyOf = (owner: string | null | undefined) => `noroshi.pixel.draft.${owner || "anon"}`;

/** 描きかけを残す。何も塗っていなければ消す */
export function savePixelDraft(owner: string | null | undefined, draft: PixelDraft) {
  try {
    if (isBlank(draft.cells)) kv.removeItem(keyOf(owner));
    else kv.setItem(keyOf(owner), encodePixelDraft(draft));
  } catch {
    // 端末がいっぱいなどで残せなくても、描くのは続けられる
  }
}

export function loadPixelDraft(owner: string | null | undefined): PixelDraft | null {
  try {
    return decodePixelDraft(kv.getItem(keyOf(owner)));
  } catch {
    return null;
  }
}

export function clearPixelDraft(owner: string | null | undefined) {
  try {
    kv.removeItem(keyOf(owner));
  } catch {
    // 消せなくても困らない
  }
}

/** そのアカウントの描きかけを消す（ログアウト・アカウントを外すとき） */
export const forgetPixelDraft = (owner: string) => clearPixelDraft(owner);
