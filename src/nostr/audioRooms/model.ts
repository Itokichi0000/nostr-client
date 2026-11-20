// 音声ルーム（Nostr Nests と同じ形の、声で話す部屋）の計算だけ。部品・NDK・@/ を持たない（tests/unit/audioRooms.test.ts が Node で読む）。
//
// 形は Nests（https://github.com/nostrnests/nests の NestsUI-v2 と moq-auth、2026-11-20 に読んだもの）にそろえる：
// ・部屋：kind 30312（NIP-53 の Meeting Space が元）。タグは d・title・summary・status（live / planned / ended）・starts・
//   color・streaming（声のサーバー。https）・auth（声に入る札をもらうところ。https）・relays・p（pubkey, relay, 役目）
//   NIP-53 の原文の形（room・status open / private / closed・service）も読めるようにする
// ・いる：kind 10312（置き換え型。1 人 1 部屋）。["a", 部屋], ["hand","0|1"], ["publishing","0|1"], ["muted","0|1"], ["onstage","0|1"]
//   2 分ごとに出し直し、10 分より古いものは数えない
// ・チャット：kind 1311（a タグで部屋を指す）
// ・声に入る札：POST <auth>/auth、NIP-98（kind 27235、u と method。payload は見ない）、本文 { namespace, publish }。
//   返事は { token }（JWT、10 分）。namespace は nests/30312:<pubkey>:<d>
// Nests は 2026 年に声の運び方を LiveKit から MoQ（Media over QUIC）に替えた。streaming が wss+livekit:// の部屋は、Nests も捨てている
import { parseUrl, stripTrailingSlashes } from "../../lib/urlParts";

export const AUDIO_ROOM_KIND = 30312;
export const ROOM_PRESENCE_KIND = 10312;
export const ROOM_CHAT_KIND = 1311;
export const NIP98_KIND = 27235;

/** Nests のサーバー（声を運ぶ MoQ のリレーと、札を出すところ） */
export const NESTS_SERVER = { relay: "https://moq.nostrnests.com:4443", auth: "https://moq-auth.nostrnests.com" } as const;
/** Nests が部屋・いる・チャットを読み書きするリレー（NestsUI-v2 の DefaultRelays） */
export const NESTS_RELAYS = ["wss://relay.snort.social", "wss://nos.lol", "wss://relay.damus.io", "wss://relay.ditto.pub", "wss://relay.primal.net"] as const;
/** 部屋を開くときの Nests の Web のページ */
export const NESTS_WEB = "https://nostrnests.com";

/** 声のサーバーとして受け付けるホスト（いまは Nests だけ。知らないホストには札をもらいに行かない・つながない） */
export const ALLOWED_AUDIO_HOSTS = ["moq.nostrnests.com", "moq-auth.nostrnests.com"] as const;

/** いるの出し直しの間と、数える長さ */
export const PRESENCE_HEARTBEAT_MS = 120_000;
export const PRESENCE_WINDOW_SEC = 600;
/** 部屋の一覧で読む長さ（Nests と同じ 7 日） */
export const ROOM_LOOKBACK_SEC = 7 * 86400;

export const MAX_TITLE = 80;
export const MAX_SUMMARY = 300;
export const MAX_ROOM_CHAT = 1000;

export type RoomStatus = "live" | "planned" | "ended";
export type RoomRole = "host" | "admin" | "speaker" | "listener";

type RawEvent = { kind?: number; pubkey: string; created_at?: number; tags: string[][]; content?: string };

export type AudioRoom = {
  pubkey: string;
  d: string;
  /** a タグの値（30312:<pubkey>:<d>） */
  coord: string;
  title: string;
  summary: string;
  status: RoomStatus;
  /** https のときだけ */
  image?: string;
  /** 声のサーバー（MoQ のリレー）。https で、受け付けるホストのときだけ */
  streaming?: string;
  /** 札をもらうところ。https で、受け付けるホストのときだけ */
  auth?: string;
  starts?: number;
  color?: string;
  relays: string[];
  /** p タグの役目（host / admin / speaker）。小文字にそろえる */
  roles: Map<string, Exclude<RoomRole, "listener">>;
  createdAt: number;
};

const HEX64 = /^[0-9a-f]{64}$/;
const tagValue = (tags: string[][], name: string) => tags.find((t) => t[0] === name && typeof t[1] === "string")?.[1];

/** 他人が書いた文字列を短くする（見えない文字の掃除は画面の cleanName） */
function clip(v: string | undefined, max: number): string {
  if (typeof v !== "string") return "";
  const chars = [...v.trim()];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
}

/**
 * 声のサーバーとして使ってよい URL か：https・ユーザー名なし・受け付けるホスト（allowedHosts）だけ。
 * allowLocal は開発のテスト用リレーのときだけ（このパソコンの http も通す）
 */
export function isAllowedAudioUrl(url: unknown, allowedHosts: readonly string[] = ALLOWED_AUDIO_HOSTS, allowLocal = false): url is string {
  if (typeof url !== "string" || url.length > 300) return false;
  const u = parseUrl(url);
  if (!u || u.username || u.password) return false;
  if (allowLocal && u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return true;
  return u.protocol === "https:" && allowedHosts.includes(u.hostname);
}

const isHttpsUrl = (url: unknown): url is string => {
  if (typeof url !== "string" || url.length > 1000) return false;
  const u = parseUrl(url);
  return !!u && u.protocol === "https:" && !!u.hostname;
};

function readStatus(raw: string | undefined): RoomStatus {
  switch ((raw ?? "").toLowerCase()) {
    case "planned":
      return "planned";
    case "ended":
    case "closed":
      return "ended";
    default:
      // Nests は status がないもの・知らないものを live とみる（NIP-53 の原文の open・private も開いている部屋）
      return "live";
  }
}

/** 部屋のイベントを読む。形のおかしいもの・声のサーバーが LiveKit のもの（Nests も捨てている）は null */
export function parseAudioRoom(e: RawEvent, opts: { allowedHosts?: readonly string[]; allowLocal?: boolean } = {}): AudioRoom | null {
  if (e.kind !== undefined && e.kind !== AUDIO_ROOM_KIND) return null;
  if (!HEX64.test(e.pubkey) || !Array.isArray(e.tags)) return null;
  const d = tagValue(e.tags, "d");
  if (!d || d.length > 200) return null;
  const title = clip(tagValue(e.tags, "title") ?? tagValue(e.tags, "room"), MAX_TITLE);
  if (!title) return null;
  const streamingRaw = tagValue(e.tags, "streaming") ?? tagValue(e.tags, "service");
  if (typeof streamingRaw === "string" && streamingRaw.toLowerCase().startsWith("wss+livekit://")) return null;
  const hosts = opts.allowedHosts ?? ALLOWED_AUDIO_HOSTS;
  const streaming = isAllowedAudioUrl(streamingRaw, hosts, opts.allowLocal) ? streamingRaw : undefined;
  const authRaw = tagValue(e.tags, "auth");
  const auth = isAllowedAudioUrl(authRaw, hosts, opts.allowLocal) ? authRaw : undefined;
  const roles = new Map<string, Exclude<RoomRole, "listener">>();
  for (const t of e.tags) {
    if (t[0] !== "p" || !HEX64.test(t[1] ?? "")) continue;
    const r = (t[3] ?? "").toLowerCase();
    const role = r === "host" || r === "owner" ? "host" : r === "admin" || r === "moderator" ? "admin" : r === "speaker" ? "speaker" : null;
    if (role && !roles.has(t[1])) roles.set(t[1], role);
    if (roles.size >= 200) break;
  }
  const relaysTag = e.tags.find((t) => t[0] === "relays");
  const relays = relaysTag ? relaysTag.slice(1).filter((u) => typeof u === "string" && u.length < 300).slice(0, 10) : [];
  const startsRaw = Number(tagValue(e.tags, "starts"));
  const image = tagValue(e.tags, "image");
  const color = tagValue(e.tags, "color");
  return {
    pubkey: e.pubkey,
    d,
    coord: `${AUDIO_ROOM_KIND}:${e.pubkey}:${d}`,
    title,
    summary: clip(tagValue(e.tags, "summary"), MAX_SUMMARY),
    status: readStatus(tagValue(e.tags, "status")),
    image: isHttpsUrl(image) ? image : undefined,
    streaming,
    auth,
    starts: Number.isFinite(startsRaw) && startsRaw > 0 ? Math.floor(startsRaw) : undefined,
    color: typeof color === "string" && /^[a-z0-9-]{1,24}$/.test(color) ? color : undefined,
    relays,
    roles,
    createdAt: e.created_at ?? 0,
  };
}

/** 声が使える部屋か（声のサーバーと札をもらうところの両方が、受け付ける場所にある） */
export const hasVoice = (room: AudioRoom) => !!room.streaming && !!room.auth;

/** その人の役目。部屋を作った人はいつもホスト */
export function roleOf(room: AudioRoom, pubkey: string | null | undefined): RoomRole {
  if (!pubkey) return "listener";
  if (pubkey === room.pubkey) return "host";
  return room.roles.get(pubkey) ?? "listener";
}

export const canSpeak = (role: RoomRole) => role !== "listener";
export const canManage = (role: RoomRole) => role === "host" || role === "admin";

/** MoQ の名前空間（moq-auth が受け付ける形：nests/<数字>:<64 桁>:<英数字と . _ ->） */
export function roomNamespace(room: Pick<AudioRoom, "pubkey" | "d">): string | null {
  const ns = `nests/${AUDIO_ROOM_KIND}:${room.pubkey}:${room.d}`;
  return /^nests\/\d+:[0-9a-f]{64}:[A-Za-z0-9._-]+$/.test(ns) ? ns : null;
}

// ─── いる（kind 10312） ─────────────────────────────

export type PresenceState = { hand: boolean; publishing: boolean; muted: boolean; onstage: boolean };
export type Presence = PresenceState & { pubkey: string; coord: string; at: number };

const flag = (v: boolean) => (v ? "1" : "0");

/** いるのタグ。coord が null なら「どの部屋にもいない」（出たとき） */
export function presenceTags(coord: string | null, s: PresenceState): string[][] {
  if (!coord) return [];
  return [["a", coord, "", "root"], ["hand", flag(s.hand)], ["publishing", flag(s.publishing)], ["muted", flag(s.muted)], ["onstage", flag(s.onstage)]];
}

/** いるを読む（10 分より古い・先の時刻すぎるものは null） */
export function parsePresence(e: RawEvent, now: number): Presence | null {
  if (e.kind !== undefined && e.kind !== ROOM_PRESENCE_KIND) return null;
  if (!HEX64.test(e.pubkey) || !Array.isArray(e.tags)) return null;
  const at = e.created_at ?? 0;
  if (at < now - PRESENCE_WINDOW_SEC || at > now + 600) return null;
  const coord = tagValue(e.tags, "a");
  if (!coord || !coord.startsWith(`${AUDIO_ROOM_KIND}:`) || coord.length > 300) return null;
  const on = (name: string) => tagValue(e.tags, name) === "1";
  return { pubkey: e.pubkey, coord, at, hand: on("hand"), publishing: on("publishing"), muted: on("muted"), onstage: on("onstage") };
}

/** 部屋ごとの、いまいる人（1 人はいちばん新しいものだけ） */
export function presenceByRoom(list: Presence[]): Map<string, Map<string, Presence>> {
  const out = new Map<string, Map<string, Presence>>();
  const newest = new Map<string, Presence>();
  for (const p of list) {
    const prev = newest.get(p.pubkey);
    if (!prev || prev.at < p.at) newest.set(p.pubkey, p);
  }
  for (const p of newest.values()) {
    let room = out.get(p.coord);
    if (!room) out.set(p.coord, (room = new Map()));
    room.set(p.pubkey, p);
  }
  return out;
}

// ─── 一覧 ─────────────────────────────

/** 座標ごとにいちばん新しい部屋だけ */
export function newestRooms(rooms: AudioRoom[]): AudioRoom[] {
  const map = new Map<string, AudioRoom>();
  for (const r of rooms) {
    const prev = map.get(r.coord);
    if (!prev || prev.createdAt < r.createdAt) map.set(r.coord, r);
  }
  return [...map.values()];
}

/**
 * いまライブの部屋（Nests と同じ決まり：status が live で、10 分以内にだれかがいるか、10 分以内に出された部屋）。
 * いる人の多い順、同じなら新しい順
 */
export function liveRooms(rooms: AudioRoom[], presence: Map<string, Map<string, Presence>>, now: number): AudioRoom[] {
  return newestRooms(rooms)
    .filter((r) => r.status === "live" && ((presence.get(r.coord)?.size ?? 0) > 0 || r.createdAt >= now - PRESENCE_WINDOW_SEC))
    .sort((a, b) => (presence.get(b.coord)?.size ?? 0) - (presence.get(a.coord)?.size ?? 0) || b.createdAt - a.createdAt);
}

// ─── 部屋を作る・変える ─────────────────────────────

export type RoomDraft = { title: string; summary?: string };

/** 部屋の d（Nests と同じく UUID v4 の形。名前空間に使える文字だけ） */
export function newRoomId(random: Uint8Array): string {
  if (random.length < 16) throw new Error("random too short");
  const b = Array.from(random.slice(0, 16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = b.map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 新しい部屋のタグ（Nests の NewRoom と同じ並び。作った人をホストとして p タグにも入れる） */
export function roomTags(d: string, draft: RoomDraft, host: string, now: number, server: { relay: string; auth: string } = NESTS_SERVER, relays: readonly string[] = NESTS_RELAYS): string[][] {
  const title = clip(draft.title, MAX_TITLE);
  if (!title) throw new Error("title required");
  const tags: string[][] = [
    ["d", d],
    ["title", title],
    ["status", "live"],
    ["starts", String(now)],
    ["color", "gradient-1"],
    ["streaming", server.relay],
    ["auth", server.auth],
    ["relays", ...relays],
    ["p", host, "", "host"],
  ];
  const summary = clip(draft.summary, MAX_SUMMARY);
  if (summary) tags.push(["summary", summary]);
  return tags;
}

/** 話す人にする・外す（p タグの役目を変える。ホスト・管理の人は変えない。知らないタグは残す） */
export function withSpeaker(tags: string[][], pubkey: string, on: boolean): string[][] {
  if (!HEX64.test(pubkey)) return tags;
  const out: string[][] = [];
  let found = false;
  for (const t of tags) {
    if (t[0] === "p" && t[1] === pubkey) {
      const r = (t[3] ?? "").toLowerCase();
      if (r === "host" || r === "admin" || r === "owner" || r === "moderator") {
        out.push(t);
        found = true;
        continue;
      }
      if (on && !found) out.push(["p", pubkey, t[2] ?? "", "speaker"]);
      found = true;
      continue;
    }
    out.push(t);
  }
  if (on && !found) out.push(["p", pubkey, "", "speaker"]);
  return out;
}

/** 部屋を終える（status を ended に。ends を付ける） */
export function endedTags(tags: string[][], now: number): string[][] {
  const out = tags.filter((t) => t[0] !== "status" && t[0] !== "ends");
  out.push(["status", "ended"], ["ends", String(now)]);
  return out;
}

/** チャットのタグ（a タグで部屋を指す） */
export const roomChatTags = (coord: string): string[][] => [["a", coord, "", "root"]];

// ─── 声に入る札（NIP-98 → moq-auth） ─────────────────────────────

/** 札をもらう URL（<auth>/auth） */
export function authEndpoint(authBase: string): string {
  return `${stripTrailingSlashes(authBase)}/auth`;
}

/** 札をもらうときに署名する NIP-98 のイベント（kind 27235、u と method） */
export function nip98Template(url: string, method: string, now: number): { kind: number; content: string; created_at: number; tags: string[][] } {
  return { kind: NIP98_KIND, content: "", created_at: now, tags: [["u", url], ["method", method.toUpperCase()]] };
}

/** 札をもらうときの本文 */
export function authBody(namespace: string, publish: boolean): string {
  return JSON.stringify({ namespace, publish });
}

/** 札の返事を読む（{ token }。JWT の形で、長すぎないものだけ） */
export function parseAuthResponse(json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const token = (json as { token?: unknown }).token;
  if (typeof token !== "string" || token.length > 8192) return null;
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(token) ? token : null;
}

/** 声のサーバーにつなぐ URL（Nests：<relay>/<namespace>?jwt=<札>。名前空間は roomNamespace で確かめた英数字と記号だけ） */
export function relayConnectUrl(relay: string, namespace: string, token: string): string | null {
  if (!/^nests\/\d+:[0-9a-f]{64}:[A-Za-z0-9._-]+$/.test(namespace)) return null;
  return `${stripTrailingSlashes(relay)}/${namespace}?jwt=${encodeURIComponent(token)}`;
}

/** Nests の Web で部屋を開く URL */
export const nestsRoomUrl = (naddr: string) => `${NESTS_WEB}/room/${naddr}`;
