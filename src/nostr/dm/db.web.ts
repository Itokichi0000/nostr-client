// Web 版：復号した DM は、このブラウザの中（localStorage）にだけ置く（iPhone 版の SQLite と同じく、端末の外には出さない）。
// 置かないと、開き直すたびに全部の DM の復号をブラウザ拡張・署名アプリに頼み直すことになる。ログアウトで消す
import type { DmMessage } from "./types";

type Stored = { messages: DmMessage[]; processed: string[] };

/** 「読んだ」記録の上限（DM 以外の封筒も入るので、古いものから捨てる） */
const MAX_PROCESSED = 5000;

const keyOf = (owner: string) => `noroshi.dm.${owner}`;
const cache = new Map<string, { messages: Map<string, DmMessage>; processed: Set<string> }>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function load(owner: string) {
  let entry = cache.get(owner);
  if (entry) return entry;
  let stored: Stored = { messages: [], processed: [] };
  try {
    const raw = globalThis.localStorage?.getItem(keyOf(owner));
    if (raw) stored = JSON.parse(raw) as Stored;
  } catch {
    // 壊れていたら空から始める（DM はリレーから読み直せる）
  }
  entry = { messages: new Map(stored.messages.map((m) => [m.id, m])), processed: new Set(stored.processed) };
  cache.set(owner, entry);
  return entry;
}

function writeNow(owner: string) {
  const timer = timers.get(owner);
  if (timer) clearTimeout(timer);
  timers.delete(owner);
  const entry = cache.get(owner);
  if (!entry) return;
  const stored: Stored = { messages: [...entry.messages.values()], processed: [...entry.processed].slice(-MAX_PROCESSED) };
  try {
    globalThis.localStorage?.setItem(keyOf(owner), JSON.stringify(stored));
  } catch {
    // 容量が足りないときは、このタブの中だけで持つ
  }
}

// ページを閉じる・読み込み直すときは、まとめ書きの 0.4 秒を待たずに書く（届いた直後の DM が消えないように）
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
  return [...load(owner).messages.values()].sort((a, b) => a.createdAt - b.createdAt);
}
export function loadProcessed(owner: string): Set<string> {
  return new Set(load(owner).processed);
}
export function saveMessage(owner: string, m: DmMessage) {
  const entry = load(owner);
  if (entry.messages.has(m.id)) return;
  entry.messages.set(m.id, m);
  persist(owner);
}
export function markProcessed(owner: string, eventId: string) {
  const entry = load(owner);
  if (entry.processed.has(eventId)) return;
  entry.processed.add(eventId);
  persist(owner);
}
export function clearOwner(owner: string) {
  const timer = timers.get(owner);
  if (timer) clearTimeout(timer);
  timers.delete(owner);
  cache.delete(owner);
  try {
    globalThis.localStorage?.removeItem(keyOf(owner));
  } catch {
    // 消せなくても続ける
  }
}
/** 「読んだ」の記録だけを消す（読めた本文は残す）。DM を最初から読み直すとき */
export function clearProcessed(owner: string) {
  const entry = load(owner);
  entry.processed.clear();
  persist(owner);
}
