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

// ─── 管理（NIP-29 の 9000〜9010）・ピン留め（39005）・部屋の絵文字 ───

/** 1 つのピン留めの一覧に入れる数の上限（リレーにも上限があることが多い） */
export const MAX_GROUP_PINS = 20;
/** 役の名前（他人が書く。長すぎ・おかしな文字のものは捨てる） */
const ROLE = /^[\p{L}\p{N}_ -]{1,32}$/u;

/** 管理者の一覧（kind 39001）の p タグから、公開鍵 → 役の名前 */
export function adminRoles(tags: readonly string[][]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const t of tags) {
    if (t[0] !== "p" || !HEX.test(t[1] ?? "")) continue;
    const roles = t.slice(2).filter((r) => typeof r === "string" && ROLE.test(r)).slice(0, 8);
    out.set(t[1], [...new Set([...(out.get(t[1]) ?? []), ...roles])]);
  }
  return out;
}

/** 部屋の役の一覧（kind 39003 の role タグ） */
export function roleNames(tags: readonly string[][]): string[] {
  const out: string[] = [];
  for (const t of tags) if (t[0] === "role" && ROLE.test(t[1] ?? "") && !out.includes(t[1])) out.push(t[1]);
  return out.slice(0, 20);
}

/** ピン留めの一覧（kind 39005）の e タグの id を、並びのまま（重ねない・おかしな値は捨てる） */
export function parsePins(tags: readonly string[][]): string[] {
  const out: string[] = [];
  for (const t of tags) if (t[0] === "e" && HEX.test(t[1] ?? "") && !out.includes(t[1])) out.push(t[1]);
  return out.slice(0, MAX_GROUP_PINS);
}

/** ピン留めを付ける（いちばん前へ）・外す。上限を超えたら古いもの（うしろ）から落とす */
export function withPin(pins: readonly string[], id: string, on: boolean): string[] {
  const rest = pins.filter((p) => p !== id && HEX.test(p));
  return (on && HEX.test(id) ? [id, ...rest] : rest).slice(0, MAX_GROUP_PINS);
}

/** ピン留めの一覧を送る kind 9010（update-pin-list）のタグ。一覧はいつも全部を送る（空なら全部外す） */
export function pinListTags(groupId: string, pins: readonly string[]): string[][] {
  return [["h", groupId], ...parsePins(pins.map((id) => ["e", id])).map((id) => ["e", id])];
}

/** 人を入れる・役を付ける kind 9000（put-user）のタグ。役がなければ、役を外してメンバーのまま */
export function putUserTags(groupId: string, pubkey: string, roles: readonly string[]): string[][] {
  if (!HEX.test(pubkey)) throw new Error("bad pubkey");
  return [["h", groupId], ["p", pubkey, ...roles.filter((r) => ROLE.test(r)).slice(0, 8)]];
}

/** 人を外す kind 9001（remove-user）のタグ */
export function removeUserTags(groupId: string, pubkey: string): string[][] {
  if (!HEX.test(pubkey)) throw new Error("bad pubkey");
  return [["h", groupId], ["p", pubkey]];
}

/** 発言を消す kind 9005（delete-event）のタグ */
export function deleteEventTags(groupId: string, id: string): string[][] {
  if (!HEX.test(id)) throw new Error("bad id");
  return [["h", groupId], ["e", id]];
}

/**
 * 管理者が消した発言の id。この部屋の kind 9005 のうち、書いた人が管理者の一覧（39001）にいるものだけ。
 * リレーは消した発言を配らなくなるが、もう受け取っていた分・消さないリレーの分もここで隠す
 */
export function deletedByAdmins(events: readonly GroupEventShape[], admins: ReadonlySet<string>, groupId: string): Set<string> {
  const out = new Set<string>();
  for (const e of events) {
    if (e.kind !== 9005 || !admins.has(e.pubkey) || !belongsToGroup(e, groupId)) continue;
    for (const t of e.tags) if (t[0] === "e" && HEX.test(t[1] ?? "")) out.add(t[1]);
  }
  return out;
}

export type RoomEmoji = { shortcode: string; url: string };
const SHORTCODE = /^[a-zA-Z0-9_-]{1,40}$/;
/** 他人が書いた絵文字の画像の URL：https だけ・長すぎず、空白のないもの */
const isHttpsImage = (url: string) => url.length <= 600 && url.startsWith("https://") && url.length > 12 && !/\s/.test(url);

/**
 * 部屋で最近使われたカスタム絵文字（NIP-30 の emoji タグ）。新しい発言・リアクションから順に、同じ名前は 1 つだけ。
 * 渡すのは、この部屋の、署名を確かめたイベントだけ
 */
export function roomEmojis(events: readonly GroupEventShape[], groupId: string, muted: ReadonlySet<string>, limit = 24): RoomEmoji[] {
  const seen = new Set<string>();
  const out: RoomEmoji[] = [];
  const sorted = [...events].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
  for (const e of sorted) {
    if ((e.kind !== 9 && e.kind !== 7) || muted.has(e.pubkey) || !belongsToGroup(e, groupId)) continue;
    for (const t of e.tags) {
      if (t[0] !== "emoji" || !SHORTCODE.test(t[1] ?? "") || !isHttpsImage(t[2] ?? "") || seen.has(t[1])) continue;
      seen.add(t[1]);
      out.push({ shortcode: t[1], url: t[2] });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** リアクションの見出し：♥（+）・👎（-）・カスタム絵文字（:name: と emoji タグの画像）・そのほかの文字 */
export function reactionLabel(event: GroupEventShape): { label: string; url?: string } | null {
  const c = event.content;
  if (!c || c === "+") return { label: "♥" };
  if (c === "-") return { label: "👎" };
  const code = /^:([a-zA-Z0-9_-]{1,40}):$/.exec(c)?.[1];
  if (code) {
    const url = event.tags.find((t) => t[0] === "emoji" && t[1] === code)?.[2];
    return url && isHttpsImage(url) ? { label: c, url } : { label: c };
  }
  return c.length <= 12 ? { label: c } : null;
}
