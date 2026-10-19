// Web 版（画面確認用）はメモリにだけ置く
import type { DmMessage } from "./types";

const messages = new Map<string, DmMessage[]>();
const processed = new Map<string, Set<string>>();

export function loadMessages(owner: string): DmMessage[] {
  return [...(messages.get(owner) ?? [])];
}
export function loadProcessed(owner: string): Set<string> {
  return new Set(processed.get(owner) ?? []);
}
export function saveMessage(owner: string, m: DmMessage) {
  const list = messages.get(owner) ?? [];
  if (!list.some((x) => x.id === m.id)) list.push(m);
  messages.set(owner, list);
}
export function markProcessed(owner: string, eventId: string) {
  const set = processed.get(owner) ?? new Set<string>();
  set.add(eventId);
  processed.set(owner, set);
}
export function clearOwner(owner: string) {
  messages.delete(owner);
  processed.delete(owner);
}
