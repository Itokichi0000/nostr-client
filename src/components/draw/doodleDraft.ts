// 描きかけの落書きを、端末に残す（誤って閉じても・アプリが落ちても、次に開くと続きから描ける）。
// 置き場はアカウントごと・場面ごと（新しい投稿／返信先ごと／スタンプ／DM の会話ごと）。リレーには出さない。
// 手書き DM の描きかけも入るので、ログアウト・アカウントを外すときに消す（nostr/forgetAccount.ts）
import { decodeDoodle, encodeDoodle, type DoodleDoc } from "@/lib/doodleCodec";
import { kv } from "@/lib/kv";

const PREFIX = "noroshi.doodle.draft";
/** 残しておく描きかけの数（古いものから消す） */
const MAX_SLOTS = 12;
/** 端末に残す大きさの上限（文字数）。これより大きい絵は残さない（保存は同期で、大きいと画面が止まる） */
const MAX_CHARS = 600_000;

const who = (owner: string | null | undefined) => owner || "anon";
const keyOf = (owner: string | null | undefined, slot: string) => `${PREFIX}.${who(owner)}.${slot}`;
const indexKey = (owner: string | null | undefined) => `${PREFIX}.index.${who(owner)}`;

function readIndex(owner: string | null | undefined): string[] {
  try {
    const v = JSON.parse(kv.getItem(indexKey(owner)) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string").slice(0, 50) : [];
  } catch {
    return [];
  }
}

/** 描きかけを残す。線がなければ消す。残せたら true */
export function saveDoodleDraft(owner: string | null | undefined, slot: string, doc: DoodleDoc): boolean {
  try {
    if (doc.strokes.length === 0) {
      clearDoodleDraft(owner, slot);
      return true;
    }
    // 端末に残すぶんは間引かない（開き直すたびに線が変わらないように）。大きすぎるときだけ間引く
    const text = encodeDoodle(doc, MAX_CHARS, [0, 1.2, 2.5]);
    if (!text) return false;
    kv.setItem(keyOf(owner, slot), text);
    const index = readIndex(owner).filter((s) => s !== slot);
    index.push(slot);
    while (index.length > MAX_SLOTS) {
      const old = index.shift();
      if (old) kv.removeItem(keyOf(owner, old));
    }
    kv.setItem(indexKey(owner), JSON.stringify(index));
    return true;
  } catch {
    // 端末がいっぱいなどで残せなくても、描くのは続けられる
    return false;
  }
}

export function loadDoodleDraft(owner: string | null | undefined, slot: string): DoodleDoc | null {
  try {
    const text = kv.getItem(keyOf(owner, slot));
    return text ? decodeDoodle(text, MAX_CHARS + 1000) : null;
  } catch {
    return null;
  }
}

export function clearDoodleDraft(owner: string | null | undefined, slot: string) {
  try {
    kv.removeItem(keyOf(owner, slot));
    const index = readIndex(owner);
    if (index.includes(slot)) kv.setItem(indexKey(owner), JSON.stringify(index.filter((s) => s !== slot)));
  } catch {
    // 消せなくても困らない
  }
}

/** そのアカウントの描きかけを全部消す（ログアウト・アカウントを外すとき） */
export function forgetDoodleDrafts(owner: string) {
  try {
    for (const slot of readIndex(owner)) kv.removeItem(keyOf(owner, slot));
    kv.removeItem(indexKey(owner));
  } catch {
    // 消せなくても困らない
  }
}
