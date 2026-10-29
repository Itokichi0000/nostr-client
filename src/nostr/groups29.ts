// リレーのグループ（NIP-29）：Discord のような、1 つのリレーが持つ部屋。だれでも読める部屋・入る許可が要る部屋がある。
//   - 部屋の名前など：リレーが署名する kind 39000（d に部屋の id）、メンバー：kind 39002
//   - 発言：kind 9（h タグに部屋の id、previous に最近の発言の id の頭 8 文字）
//   - 入る・出る：kind 9021 / 9022、部屋を作る：kind 9007、名前を変える：kind 9002
//   - 自分の入っている部屋の一覧：kind 10009（group タグに id・リレー・名前）
// 部屋のやりとりは、そのリレーにだけ送り、そのリレーからだけ読む
import { NDKEvent, NDKRelaySet, NDKSubscriptionCacheUsage, normalizeRelayUrl, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

import { allowRelayAuth } from "./dm/store";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { holdRelay, releaseRelay } from "./relayUse";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent } from "./signers";
import { fetchNoRedirect } from "@/lib/safeFetch";

export const GROUP_META = 39000;
export const GROUP_ADMINS = 39001;
export const GROUP_MEMBERS = 39002;
export const GROUP_CHAT = 9;
export const GROUP_JOIN = 9021;
export const GROUP_LEAVE = 9022;
export const GROUP_CREATE = 9007;
export const GROUP_EDIT = 9002;
export const GROUP_LIST = 10009;

/** よく使われているグループのリレー */
export const GROUP_RELAYS = ["wss://groups.0xchat.com", "wss://relay.groups.nip29.com", "wss://groups.fiatjaf.com"];

export type Group = {
  id: string;
  relay: string;
  name: string;
  about: string;
  picture?: string;
  /** だれでも読める */
  isPublic: boolean;
  /** 許可なしで入れる */
  isOpen: boolean;
  members?: number;
};

export type GroupRef = { id: string; relay: string; name?: string };

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};
export const groupKey = (g: GroupRef) => `${norm(g.relay)}'${g.id}`;
const host = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

// ─── リレーの公開鍵（NIP-11）。部屋の情報（39000）は、そのリレーの署名のものだけを信じる ───

const relayKeys = new Map<string, Promise<string | null>>();

function isLocal(url: string) {
  return /^wss?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url);
}

export function relayPubkey(url: string): Promise<string | null> {
  const u = norm(url);
  // 同じパソコンのリレー（開発・確認）には聞かない（ページの CSP が http を許していない）
  if (isLocal(u)) return Promise.resolve(null);
  let p = relayKeys.get(u);
  if (!p) {
    // リレーの情報（NIP-11）。転送は受けず、大きすぎる返事は読まない
    p = fetchNoRedirect(u.replace(/^ws/, "http"), { headers: { accept: "application/nostr+json" } })
      .then((r) => (r.ok ? r.text() : null))
      .then((t) => (t && t.length <= 64 * 1024 ? (JSON.parse(t) as { pubkey?: unknown }) : null))
      .then((j: { pubkey?: unknown } | null) => (typeof j?.pubkey === "string" && /^[0-9a-f]{64}$/.test(j.pubkey) ? j.pubkey : null))
      .catch(() => null);
    relayKeys.set(u, p);
  }
  return p;
}

/** この部屋の情報を信じてよいか（リレーの公開鍵がわかればその署名だけ。開発・確認の同じパソコンのリレーは何でも） */
async function trustMeta(relay: string, e: NDKEvent): Promise<boolean> {
  if (!(await verified(e))) return false;
  const key = await relayPubkey(relay);
  if (key) return e.pubkey === key;
  return isLocal(relay);
}

function parseMeta(relay: string, e: NDKEvent): Group | null {
  const id = e.tagValue("d");
  if (!id) return null;
  const has = (k: string) => e.tags.some((t) => t[0] === k);
  const picture = e.tagValue("picture");
  return {
    id,
    relay: norm(relay),
    name: (e.tagValue("name") || id).slice(0, 80),
    about: (e.tagValue("about") ?? "").slice(0, 400),
    picture: picture && /^https:\/\//.test(picture) ? picture : undefined,
    isPublic: !has("private"),
    isOpen: !has("closed"),
  };
}

/** リレーを、使っているあいだつないでおき、認証も許す */
export function useGroupRelay(relay: string | null) {
  useEffect(() => {
    if (!relay) return;
    holdRelay(relay, "nip29");
    const off = allowRelayAuth(relay);
    return () => {
      off();
      releaseRelay(relay, "nip29");
    };
  }, [relay]);
}

function subscribeOn(relay: string, filters: NDKFilter[], opts: { live: boolean; onEvent: (e: NDKEvent) => void; onEose?: () => void }) {
  return ndk.subscribe(filters, {
    closeOnEose: !opts.live,
    cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
    relaySet: NDKRelaySet.fromRelayUrls([relay], ndk),
    onEvent: opts.onEvent,
    onEose: opts.onEose,
  });
}

/** リレーにある部屋の一覧 */
export function useGroupDirectory(relay: string | null): { groups: Group[]; loading: boolean } {
  const [st, setSt] = useState<{ relay: string | null; groups: Group[]; loading: boolean }>({ relay: null, groups: [], loading: true });
  useGroupRelay(relay);
  useEffect(() => {
    if (!relay) return;
    const found = new Map<string, Group>();
    const members = new Map<string, number>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setSt({ relay, groups: [...found.values()].map((g) => ({ ...g, members: members.get(g.id) })), loading: false });
    };
    const sub = subscribeOn(relay, [{ kinds: [GROUP_META, GROUP_MEMBERS], limit: 300 } as NDKFilter], {
      live: false,
      onEvent: (e) =>
        void trustMeta(relay, e).then((ok) => {
          if (!ok) return;
          const id = e.tagValue("d");
          if (!id) return;
          if (e.kind === GROUP_MEMBERS) members.set(id, e.tags.filter((t) => t[0] === "p").length);
          else {
            const g = parseMeta(relay, e);
            if (g) found.set(id, g);
          }
          timer ??= setTimeout(flush, 150);
        }),
      onEose: () => setTimeout(flush, 500),
    });
    const stop = setTimeout(flush, 8000);
    return () => {
      clearTimeout(stop);
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [relay]);
  const cur = st.relay === relay ? st : { groups: [], loading: true };
  return { groups: useMemo(() => [...cur.groups].sort((a, b) => (b.members ?? 0) - (a.members ?? 0)), [cur.groups]), loading: cur.loading };
}

/** 1 つの部屋の情報とメンバー */
export function useGroup(ref: GroupRef | null): { group: Group | null; members: string[]; admins: string[]; loading: boolean } {
  const key = ref ? groupKey(ref) : "";
  const [st, setSt] = useState<{ key: string; group: Group | null; members: string[]; admins: string[]; loading: boolean }>({
    key: "",
    group: null,
    members: [],
    admins: [],
    loading: true,
  });
  useGroupRelay(ref?.relay ?? null);
  useEffect(() => {
    if (!ref) return;
    const latest = new Map<number, number>();
    const sub = subscribeOn(ref.relay, [{ kinds: [GROUP_META, GROUP_ADMINS, GROUP_MEMBERS], "#d": [ref.id] } as NDKFilter], {
      live: true,
      onEvent: (e) =>
        void trustMeta(ref.relay, e).then((ok) => {
          if (!ok || (latest.get(e.kind ?? 0) ?? 0) > (e.created_at ?? 0)) return;
          latest.set(e.kind ?? 0, e.created_at ?? 0);
          setSt((cur) => {
            const base = cur.key === key ? cur : { key, group: null, members: [], admins: [], loading: false };
            if (e.kind === GROUP_META) return { ...base, key, group: parseMeta(ref.relay, e), loading: false };
            const ps = e.tags.filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]);
            return e.kind === GROUP_ADMINS ? { ...base, key, admins: ps } : { ...base, key, members: ps };
          });
        }),
      onEose: () => setTimeout(() => setSt((cur) => (cur.key === key ? { ...cur, loading: false } : { key, group: null, members: [], admins: [], loading: false })), 500),
    });
    return () => sub.stop();
  }, [ref?.id, ref?.relay, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return st.key === key ? st : { group: null, members: [], admins: [], loading: true };
}

/** 部屋の発言（新しいものが下）。届いたものはまとめて画面に出す */
export function useGroupChat(ref: GroupRef | null): { messages: NDKEvent[]; loading: boolean } {
  const key = ref ? groupKey(ref) : "";
  const [st, setSt] = useState<{ key: string; messages: NDKEvent[]; loading: boolean }>({ key: "", messages: [], loading: true });
  useEffect(() => {
    if (!ref) return;
    const byId = new Map<string, NDKEvent>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setSt({ key, messages: [...byId.values()].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)).slice(-300), loading: false });
    };
    const sub = subscribeOn(ref.relay, [{ kinds: [GROUP_CHAT, GROUP_JOIN, GROUP_LEAVE], "#h": [ref.id], limit: 150 } as NDKFilter], {
      live: true,
      onEvent: (e) =>
        void verified(e).then((ok) => {
          if (!ok || byId.has(e.id)) return;
          byId.set(e.id, e);
          timer ??= setTimeout(flush, 120);
        }),
      onEose: () => setTimeout(flush, 200),
    });
    localEcho.set(key, (e) => {
      byId.set(e.id, e);
      flush();
    });
    return () => {
      localEcho.delete(key);
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [ref?.id, ref?.relay, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return st.key === key ? st : { messages: [], loading: true };
}

/** 送った発言を、リレーから戻る前に出す */
const localEcho = new Map<string, (e: NDKEvent) => void>();

async function sendToGroup(ref: GroupRef, kind: number, content: string, tags: string[][]): Promise<NDKEvent> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const ev = new NDKEvent(ndk, { kind, content, tags: [["h", ref.id], ...tags] });
  await signEvent(ev);
  const res = await publishFast(ev, { relaySet: NDKRelaySet.fromRelayUrls([ref.relay], ndk), timeoutMs: 12_000 });
  void res;
  return ev;
}

/** 発言する。previous に、最近の発言の id の頭 8 文字を 3 つまで入れる（NIP-29：ほかのリレーへ持ち出されたものを見分ける） */
export async function sendGroupMessage(ref: GroupRef, text: string, recent: NDKEvent[]): Promise<void> {
  const previous = recent
    .filter((e) => e.kind === GROUP_CHAT)
    .slice(-3)
    .map((e) => e.id.slice(0, 8));
  const ev = await sendToGroup(ref, GROUP_CHAT, text.trim(), previous.length > 0 ? [["previous", ...previous]] : []);
  localEcho.get(groupKey(ref))?.(ev);
}

// ─── 自分の部屋の一覧（kind 10009） ──────────────────────

type MyGroupsState = { owner: string | null; list: GroupRef[]; event: NDKEvent | null; ready: boolean };
export const useMyGroups = create<MyGroupsState>()(() => ({ owner: null, list: [], event: null, ready: false }));

function parseList(e: NDKEvent): GroupRef[] {
  return e.tags
    .filter((t) => t[0] === "group" && t[1] && /^wss?:\/\//.test(t[2] ?? ""))
    .map((t) => ({ id: t[1], relay: norm(t[2]), name: t[3] || undefined }));
}

/** 自分の一覧を読む（画面が開いているあいだ） */
export function useWatchMyGroups(owner: string | null) {
  useEffect(() => {
    if (!owner) return;
    if (useMyGroups.getState().owner !== owner) useMyGroups.setState({ owner, list: [], event: null, ready: false });
    const sub = ndk.subscribe(
      { kinds: [GROUP_LIST], authors: [owner] },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) =>
          void verified(e).then((ok) => {
            const cur = useMyGroups.getState();
            if (!ok || e.pubkey !== owner || cur.owner !== owner) return;
            if (cur.event && (cur.event.created_at ?? 0) >= (e.created_at ?? 0)) return;
            useMyGroups.setState({ list: parseList(e), event: e });
          }),
        onEose: () => useMyGroups.getState().owner === owner && useMyGroups.setState({ ready: true }),
      },
    );
    const t = setTimeout(() => useMyGroups.getState().owner === owner && useMyGroups.setState({ ready: true }), 6000);
    return () => {
      clearTimeout(t);
      sub.stop();
    };
  }, [owner]);
}

async function editMyGroups(mutate: (tags: string[][]) => string[][]) {
  const { event, ready, owner } = useMyGroups.getState();
  if (!ready) throw new Error("一覧を読み込み中です。少し待ってからもう一度お試しください");
  const tags = mutate((event?.tags ?? []).map((t) => [...t]));
  const ev = new NDKEvent(ndk, { kind: GROUP_LIST, content: event?.content ?? "", tags, ...(owner ? { pubkey: owner } : {}) });
  await signAndPublishReplaceable(ev, (event?.created_at ?? 0) + 1);
  useMyGroups.setState({ event: ev, list: parseList(ev) });
}

/** 部屋に入る（許可が要る部屋では、入りたいと伝える）。自分の一覧にも入れる */
export async function joinGroup(g: Group): Promise<void> {
  await sendToGroup(g, GROUP_JOIN, "", []);
  await editMyGroups((tags) => (tags.some((t) => t[0] === "group" && t[1] === g.id && norm(t[2] ?? "") === g.relay) ? tags : [...tags, ["group", g.id, g.relay, g.name]]));
}

export async function leaveGroup(g: GroupRef): Promise<void> {
  await sendToGroup(g, GROUP_LEAVE, "", []).catch(() => undefined);
  await editMyGroups((tags) => tags.filter((t) => !(t[0] === "group" && t[1] === g.id && norm(t[2] ?? "") === norm(g.relay))));
}

/** 部屋を作る（リレーが許していれば。作った人が管理者になる） */
export async function createGroup(relay: string, name: string, about: string, open: boolean): Promise<Group> {
  const n = name.trim();
  if (!n) throw new Error("部屋の名前を入れてください");
  const id = Math.random().toString(36).slice(2, 10);
  const ref = { id, relay: norm(relay) };
  try {
    await sendToGroup(ref, GROUP_CREATE, "", []);
  } catch (e) {
    throw new Error(`${host(relay)} は部屋を作らせてくれませんでした（${e instanceof Error ? e.message : String(e)}）`);
  }
  const meta: string[][] = [["name", n], ["about", about.trim()], [open ? "open" : "closed"], ["public"]];
  await sendToGroup(ref, GROUP_EDIT, "", meta).catch(() => undefined);
  const g: Group = { id, relay: ref.relay, name: n, about: about.trim(), isPublic: true, isOpen: open };
  await editMyGroups((tags) => [...tags, ["group", id, ref.relay, n]]);
  return g;
}

export const groupHost = host;
