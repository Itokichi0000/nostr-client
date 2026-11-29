// Web 版・Mac アプリ：復号した DM は、このブラウザの中（localStorage）にだけ置く（iPhone 版の SQLite と同じく、端末の外には出さない）。
// 置かないと、開き直すたびに全部の DM の復号をブラウザ拡張・署名アプリに頼み直すことになる。ログアウトで消す。
// 平文では置かない：lib/atRest.ts で暗号化してから置く（鍵は取り出せない形で IndexedDB に置く）。
// 前の版が平文で置いた記録は、開いたときに読んで暗号化して置き直す。
// 守れるのは、プロフィールのフォルダ・バックアップの写し・localStorage を読む拡張機能。このページの中で動くスクリプトからは守れない。
// 開くのは非同期なので、読む前に prepareDb を待つ（dm/store.ts の startDmSync）
import { atRest } from "@/lib/atRestKeyStore";

import type { DmMessage } from "./types";

type Stored = { messages: DmMessage[]; processed: string[] };
type Entry = { messages: Map<string, DmMessage>; processed: Set<string> };

/** 「読んだ」記録の上限（DM 以外の封筒も入るので、古いものから捨てる） */
const MAX_PROCESSED = 5000;

const keyOf = (owner: string) => `noroshi.dm.${owner}`;
const cache = new Map<string, Entry>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** 置いてある記録を開き終えたアカウント（それまでは書かない。開く前に書くと、置いてある記録を消してしまう） */
const ready = new Set<string>();
const preparing = new Map<string, Promise<void>>();
/** 開き終える前に書こうとしたアカウント（開き終えたら書く） */
const dirty = new Set<string>();
/** ログアウトで消した回数（消す前に始めた読み書きを、あとから効かせない） */
const generation = new Map<string, number>();
/** 最後に始めた書き込みの番号（暗号化の終わる順が入れ替わっても、古い方で上書きしない） */
const latestWrite = new Map<string, number>();

const genOf = (owner: string) => generation.get(owner) ?? 0;

function entryOf(owner: string): Entry {
  let entry = cache.get(owner);
  if (!entry) {
    entry = { messages: new Map(), processed: new Set() };
    cache.set(owner, entry);
  }
  return entry;
}

async function readStored(owner: string): Promise<{ stored: Stored; legacy: boolean }> {
  const empty = { stored: { messages: [], processed: [] }, legacy: false };
  let raw: string | null = null;
  try {
    raw = globalThis.localStorage?.getItem(keyOf(owner)) ?? null;
  } catch {
    return empty;
  }
  if (!raw) return empty;
  // 開けない（鍵が用意できない・壊れている）ときは空から始める（DM はリレーから読み直せる）
  const opened = await atRest.open(raw, keyOf(owner)).catch(() => null);
  if (!opened) return empty;
  try {
    const stored = JSON.parse(opened.value) as Stored;
    return { stored: { messages: stored.messages ?? [], processed: stored.processed ?? [] }, legacy: opened.legacy };
  } catch {
    return empty;
  }
}

/** 置いてある記録を開いて、メモリーに読む（何度呼んでも 1 回だけ開く） */
export function prepareDb(owner: string): Promise<void> {
  const have = preparing.get(owner);
  if (have) return have;
  const gen = genOf(owner);
  const p = readStored(owner).then(({ stored, legacy }) => {
    if (genOf(owner) !== gen) return;
    const entry = entryOf(owner);
    // 開いているあいだに届いたものも残す
    for (const m of stored.messages) if (!entry.messages.has(m.id)) entry.messages.set(m.id, m);
    entry.processed = new Set([...stored.processed, ...entry.processed]);
    ready.add(owner);
    // 前の版の平文は、暗号化して置き直す
    if (dirty.delete(owner) || legacy) writeNow(owner);
  });
  preparing.set(owner, p);
  return p;
}

/** prepareDb が終わっているか */
export function dbReady(owner: string): boolean {
  return ready.has(owner);
}

function writeNow(owner: string) {
  const timer = timers.get(owner);
  if (timer) clearTimeout(timer);
  timers.delete(owner);
  const entry = cache.get(owner);
  if (!entry) return;
  if (!ready.has(owner)) {
    // まだ開いていない：開き終えたら書く（prepareDb が書く）
    dirty.add(owner);
    void prepareDb(owner);
    return;
  }
  const stored: Stored = { messages: [...entry.messages.values()], processed: [...entry.processed].slice(-MAX_PROCESSED) };
  const gen = genOf(owner);
  const seq = (latestWrite.get(owner) ?? 0) + 1;
  latestWrite.set(owner, seq);
  void atRest.seal(JSON.stringify(stored), keyOf(owner)).then(
    (sealed) => {
      if (genOf(owner) !== gen || latestWrite.get(owner) !== seq) return;
      try {
        globalThis.localStorage?.setItem(keyOf(owner), sealed);
      } catch {
        // 容量が足りないときは、このタブの中だけで持つ
      }
    },
    () => {
      // 暗号化できない（鍵が用意できない）ときは、平文では置かない。このタブの中だけで持つ
    },
  );
}

// ページを閉じる・読み込み直すときは、まとめ書きの 0.4 秒を待たずに書く（届いた直後の DM が消えないように。
// 暗号化は非同期なので、閉じるのが早いと間に合わないことがある。そのときはリレーから読み直す）
let unloadHooked = false;
function hookUnload() {
  if (unloadHooked || typeof globalThis.addEventListener !== "function") return;
  unloadHooked = true;
  globalThis.addEventListener("pagehide", () => {
    for (const owner of [...timers.keys()]) writeNow(owner);
  });
}

/** まとめて書く（復号は 1 件ずつ続けて届くので、そのたびに書かない） */
function persist(owner: string) {
  if (timers.has(owner)) return;
  hookUnload();
  timers.set(
    owner,
    setTimeout(() => writeNow(owner), 400),
  );
}

export function loadMessages(owner: string): DmMessage[] {
  return [...entryOf(owner).messages.values()].sort((a, b) => a.createdAt - b.createdAt);
}
export function loadProcessed(owner: string): Set<string> {
  return new Set(entryOf(owner).processed);
}
export function saveMessage(owner: string, m: DmMessage) {
  const entry = entryOf(owner);
  if (entry.messages.has(m.id)) return;
  entry.messages.set(m.id, m);
  persist(owner);
}
export function markProcessed(owner: string, eventId: string) {
  const entry = entryOf(owner);
  if (entry.processed.has(eventId)) return;
  entry.processed.add(eventId);
  persist(owner);
}
export function clearOwner(owner: string) {
  const timer = timers.get(owner);
  if (timer) clearTimeout(timer);
  timers.delete(owner);
  generation.set(owner, genOf(owner) + 1);
  cache.delete(owner);
  ready.delete(owner);
  preparing.delete(owner);
  dirty.delete(owner);
  try {
    globalThis.localStorage?.removeItem(keyOf(owner));
  } catch {
    // 消せなくても続ける
  }
}
/** 「読んだ」の記録だけを消す（読めた本文は残す）。DM を最初から読み直すとき */
export function clearProcessed(owner: string) {
  const entry = entryOf(owner);
  entry.processed.clear();
  persist(owner);
}
