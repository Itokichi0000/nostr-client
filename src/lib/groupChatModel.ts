// Pure helpers. Signature verification and relay authorization remain in groups29.ts/the relay.
export type GroupEventShape = {
  id: string;
  pubkey: string;
  kind?: number;
  created_at?: number;
  content: string;
  tags: string[][];
};
const HEX = /^[0-9a-f]{64}$/;

export function belongsToGroup(event: GroupEventShape, groupId: string): boolean {
  const tags = event.tags.filter((t) => t[0] === "h");
  return !!groupId && tags.length === 1 && tags[0][1] === groupId && HEX.test(event.id) && HEX.test(event.pubkey);
}

// kind 10009 is a saved-room list, NOT proof of admission.
export function isConfirmedMember(me: string | null, members: readonly string[], admins: readonly string[]): boolean {
  return !!me && (members.includes(me) || admins.includes(me));
}

export function replyParentId(event: GroupEventShape): string | undefined {
  const tags = event.tags.filter((t) => t[0] === "e" && HEX.test(t[1] ?? ""));
  return tags.findLast((t) => t[3] === "reply")?.[1]
    ?? tags.findLast((t) => t[3] === "root")?.[1]
    ?? tags.filter((t) => !t[3]).at(-1)?.[1];
}

export function threadRootId(event: GroupEventShape, byId: ReadonlyMap<string, GroupEventShape>): string {
  const seen = new Set<string>();
  let current = event;
  while (seen.size < 300) {
    if (seen.has(current.id)) return event.id;
    seen.add(current.id);
    const parentId = replyParentId(current);
    if (!parentId) return current.id;
    const parent = byId.get(parentId);
    if (!parent) return parentId;
    current = parent;
  }
  return event.id;
}

export function threadMessages<T extends GroupEventShape>(messages: readonly T[], rootId: string): T[] {
  const byId = new Map(messages.filter((e) => e.kind === 9).map((e) => [e.id, e]));
  return messages.filter((e) => e.kind === 9 && (e.id === rootId || threadRootId(e, byId) === rootId));
}

// One person counts once per emoji. Use the last e/p references (NIP-25).
export function uniqueGroupReactions<T extends GroupEventShape>(
  events: readonly T[], target: GroupEventShape, groupId: string, muted: ReadonlySet<string>,
): T[] {
  const found = new Map<string, T>();
  for (const event of events) {
    if (event.kind !== 7 || !belongsToGroup(event, groupId) || muted.has(event.pubkey)) continue;
    if (event.tags.filter((t) => t[0] === "e").at(-1)?.[1] !== target.id) continue;
    if (event.tags.filter((t) => t[0] === "p").at(-1)?.[1] !== target.pubkey) continue;
    const kind = event.tags.find((t) => t[0] === "k")?.[1];
    if (kind && kind !== "9") continue;
    if (event.content.length > 64) continue;
    const label = event.content || "+";
    const key = `${event.pubkey}:${label}`;
    const old = found.get(key);
    if (!old || (event.created_at ?? 0) > (old.created_at ?? 0)) found.set(key, event);
  }
  return [...found.values()];
}

/**
 * 部屋のメッセージごとのいいね（uniqueGroupReactions と同じ決まり）を、リアクションを 1 回なめるだけで作る。
 * メッセージごとに uniqueGroupReactions を呼ぶと、メッセージの数 × リアクションの数だけ回り、にぎやかな部屋で引っかかっていた
 */
export function groupReactionMap<T extends GroupEventShape>(
  events: readonly T[], targets: readonly GroupEventShape[], groupId: string, muted: ReadonlySet<string>,
): Map<string, T[]> {
  const byId = new Map(targets.map((t) => [t.id, t]));
  const found = new Map<string, Map<string, T>>();
  for (const event of events) {
    if (event.kind !== 7 || muted.has(event.pubkey) || event.content.length > 64) continue;
    let e: string | undefined;
    let p: string | undefined;
    let k: string | undefined;
    for (const t of event.tags) {
      if (t[0] === "e") e = t[1];
      else if (t[0] === "p") p = t[1];
      else if (t[0] === "k" && k === undefined) k = t[1];
    }
    const target = e ? byId.get(e) : undefined;
    if (!target || p !== target.pubkey || (k && k !== "9") || !belongsToGroup(event, groupId)) continue;
    const label = event.content || "+";
    const key = `${event.pubkey}:${label}`;
    let mine = found.get(target.id);
    if (!mine) found.set(target.id, (mine = new Map()));
    const old = mine.get(key);
    if (!old || (event.created_at ?? 0) > (old.created_at ?? 0)) mine.set(key, event);
  }
  return new Map([...found].map(([id, m]) => [id, [...m.values()]]));
}

export function videoTimeLabel(value: string | undefined): string | null {
  if (value === undefined || !/^\d{1,6}$/.test(value)) return null;
  const n = Number(value);
  if (n > 86400) return null;
  const hours = Math.floor(n / 3600);
  const minutes = Math.floor((n % 3600) / 60);
  const seconds = String(n % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}
