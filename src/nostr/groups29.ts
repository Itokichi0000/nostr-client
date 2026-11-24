// リレーのグループ（NIP-29）：Discord のような、1 つのリレーが持つ部屋。だれでも読める部屋・入る許可が要る部屋がある。
//   - 部屋の名前など：リレーが署名する kind 39000（d に部屋の id）、メンバー：kind 39002
//   - 発言：kind 9（h タグに部屋の id、previous に最近の発言の id の頭 8 文字）
//   - 入る・出る：kind 9021 / 9022、部屋を作る：kind 9007、名前を変える：kind 9002
//   - 自分の入っている部屋の一覧：kind 10009（group タグに id・リレー・名前）
// 部屋のやりとりは、そのリレーにだけ送り、そのリレーからだけ読む
import { NDKEvent, NDKRelaySet, NDKSubscriptionCacheUsage, normalizeRelayUrl, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useCallback, useEffect, useMemo, useState } from "react";
import { create } from "zustand";

import { allowRelayAuth } from "./dm/store";
import { ndk } from "./ndk";
import { PublishError, publishFast } from "./publishFast";
import { holdRelay, releaseRelay } from "./relayUse";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent } from "./signers";
import { fetchNoRedirect, timeoutSignal } from "@/lib/safeFetch";
import { adminRoles, deleteEventTags, parsePins, pinListTags, putUserTags, removeUserTags, roleNames } from "@/lib/groupChatModel";
import { imetaTag, type UploadedMedia } from "@/lib/upload";
import { t } from "@/i18n";
import { CUSTOM_TAGS } from "./customEvents";

export const GROUP_META = 39000;
export const GROUP_ADMINS = 39001;
export const GROUP_MEMBERS = 39002;
export const GROUP_CHAT = 9;
export const GROUP_REACTION = 7;
export const GROUP_JOIN = 9021;
export const GROUP_LEAVE = 9022;
export const GROUP_CREATE = 9007;
export const GROUP_EDIT = 9002;
export const GROUP_LIST = 10009;
/** 管理（NIP-29 の moderation events）：人を入れる・役を付ける／外す／発言を消す／ピン留めの一覧 */
export const GROUP_PUT_USER = 9000;
export const GROUP_REMOVE_USER = 9001;
export const GROUP_DELETE_EVENT = 9005;
export const GROUP_PIN_LIST = 9010;
/** 部屋の役の一覧・ピン留めした発言（どちらもリレーが署名する） */
export const GROUP_ROLES = 39003;
export const GROUP_PINS = 39005;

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
    // 返事のないリレーで、部屋の情報をずっと信じられないままにしない（8 秒で打ち切り、失敗は忘れて次に聞き直す）
    p = fetchNoRedirect(u.replace(/^ws/, "http"), { headers: { accept: "application/nostr+json" }, signal: timeoutSignal(8000) })
      .then((r) => (r.ok ? r.text() : null))
      .then((t) => (t && t.length <= 64 * 1024 ? (JSON.parse(t) as { pubkey?: unknown }) : null))
      .then((j: { pubkey?: unknown } | null) => (typeof j?.pubkey === "string" && /^[0-9a-f]{64}$/.test(j.pubkey) ? j.pubkey : null))
      .catch(() => null);
    relayKeys.set(u, p);
    void p.then((key) => {
      if (!key) relayKeys.delete(u);
    });
  }
  return p;
}

/**
 * 開くときに確かめずにつないでよいリレー：はじめから入っているもの・自分の部屋の一覧にあるもの・アプリの中の一覧から選んだもの。
 * それ以外（リンクで開いたもの）は、つなぐ前に聞く。つなぐと認証（NIP-42）も許すので、知らない人のリンクだけで
 * 相手のリレーに公開鍵と IP を知らせないように
 */
const approvedRelays = new Set<string>();

export function approveGroupRelay(url: string) {
  approvedRelays.add(norm(url));
}

export function isKnownGroupRelay(url: string, mine: GroupRef[]): boolean {
  const u = norm(url);
  return isLocal(u) || approvedRelays.has(u) || GROUP_RELAYS.some((r) => norm(r) === u) || mine.some((g) => norm(g.relay) === u);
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

/**
 * リレーにある部屋の一覧。failed は「リレーの答え（EOSE）を聞けないまま時間切れになった」（部屋がないのとは別）。
 * reload でもう一度聞く
 */
export function useGroupDirectory(relay: string | null): { groups: Group[]; loading: boolean; failed: boolean; reload: () => void } {
  const [st, setSt] = useState<{ relay: string | null; tick: number; groups: Group[]; loading: boolean; ended: boolean }>({ relay: null, tick: 0, groups: [], loading: true, ended: false });
  const [tick, setTick] = useState(0);
  useGroupRelay(relay);
  useEffect(() => {
    if (!relay) return;
    const found = new Map<string, Group>();
    const members = new Map<string, number>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    // リレーが「ここまで」と答えたか（つながっていないまま NDK が終わりを知らせたときは、答えたことにしない）
    let ended = false;
    const flush = () => {
      timer = null;
      setSt({ relay, tick, groups: [...found.values()].map((g) => ({ ...g, members: members.get(g.id) })), loading: false, ended });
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
      onEose: () => {
        try {
          ended = !!ndk.pool.relays.get(normalizeRelayUrl(relay))?.connected;
        } catch {
          ended = false;
        }
        late = setTimeout(flush, 500);
      },
    });
    let late: ReturnType<typeof setTimeout> | null = null;
    const stop = setTimeout(flush, 8000);
    return () => {
      clearTimeout(stop);
      if (late) clearTimeout(late);
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [relay, tick]);
  const cur = st.relay === relay && st.tick === tick ? st : { groups: [], loading: true, ended: false };
  const groups = useMemo(() => [...cur.groups].sort((a, b) => (b.members ?? 0) - (a.members ?? 0)), [cur.groups]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { groups, loading: cur.loading, failed: !cur.loading && !cur.ended && cur.groups.length === 0, reload };
}

export type GroupState = {
  group: Group | null;
  members: string[];
  admins: string[];
  /** 管理者ごとの役（39001 の p タグの 3 つ目から） */
  roles: Map<string, string[]>;
  /** 部屋の役の一覧（39003。リレーが出していなければ空） */
  roleNames: string[];
  /** ピン留めした発言の id（39005、並びのまま）と、その一覧の時刻 */
  pins: string[];
  pinsAt: number;
  loading: boolean;
};
const EMPTY_GROUP = (loading: boolean): GroupState => ({ group: null, members: [], admins: [], roles: new Map(), roleNames: [], pins: [], pinsAt: 0, loading });

/** 1 つの部屋の情報・メンバー・管理者・役・ピン留め（どれもリレーが署名したものだけ） */
export function useGroup(ref: GroupRef | null): GroupState {
  const key = ref ? groupKey(ref) : "";
  const [st, setSt] = useState<GroupState & { key: string }>({ key: "", ...EMPTY_GROUP(true) });
  useGroupRelay(ref?.relay ?? null);
  useEffect(() => {
    if (!ref) return;
    const latest = new Map<number, number>();
    const sub = subscribeOn(ref.relay, [{ kinds: [GROUP_META, GROUP_ADMINS, GROUP_MEMBERS, GROUP_ROLES, GROUP_PINS], "#d": [ref.id] } as NDKFilter], {
      live: true,
      onEvent: (e) =>
        void trustMeta(ref.relay, e).then((ok) => {
          if (!ok || (latest.get(e.kind ?? 0) ?? 0) > (e.created_at ?? 0)) return;
          latest.set(e.kind ?? 0, e.created_at ?? 0);
          setSt((cur) => {
            const base = cur.key === key ? cur : { key, ...EMPTY_GROUP(false) };
            if (e.kind === GROUP_META) return { ...base, key, group: parseMeta(ref.relay, e), loading: false };
            if (e.kind === GROUP_ROLES) return { ...base, key, roleNames: roleNames(e.tags) };
            if (e.kind === GROUP_PINS) return { ...base, key, pins: parsePins(e.tags), pinsAt: e.created_at ?? 0 };
            if (e.kind === GROUP_ADMINS) {
              const roles = adminRoles(e.tags);
              return { ...base, key, admins: [...roles.keys()], roles };
            }
            const ps = e.tags.filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]);
            return { ...base, key, members: ps };
          });
        }),
      onEose: () => setTimeout(() => setSt((cur) => (cur.key === key ? { ...cur, loading: false } : { key, ...EMPTY_GROUP(false) })), 500),
    });
    return () => sub.stop();
  }, [ref?.id, ref?.relay, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return st.key === key ? st : EMPTY_GROUP(true);
}

/**
 * 部屋の発言とリアクション。メッセージは時系列、リアクションは別に持つ。
 * deletions：この部屋の「発言を消す」（kind 9005）。管理者のものかは、使う側が管理者の一覧（39001）で決める（deletedByAdmins）
 */
export function useGroupChat(ref: GroupRef | null): { messages: NDKEvent[]; reactions: NDKEvent[]; deletions: NDKEvent[]; loading: boolean } {
  const key = ref ? groupKey(ref) : "";
  const [st, setSt] = useState<{ key: string; messages: NDKEvent[]; reactions: NDKEvent[]; deletions: NDKEvent[]; loading: boolean }>({
    key: "", messages: [], reactions: [], deletions: [], loading: true,
  });
  useEffect(() => {
    if (!ref) return;
    const byId = new Map<string, NDKEvent>();
    const byReactionId = new Map<string, NDKEvent>();
    const byDeletionId = new Map<string, NDKEvent>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setSt({
        key,
        messages: [...byId.values()].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)).slice(-300),
        reactions: [...byReactionId.values()].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)).slice(-1000),
        deletions: [...byDeletionId.values()].slice(-500),
        loading: false,
      });
    };
    const record = (e: NDKEvent) => {
      const map = e.kind === GROUP_REACTION ? byReactionId : e.kind === GROUP_DELETE_EVENT ? byDeletionId : byId;
      if (map.has(e.id)) return;
      map.set(e.id, e);
      timer ??= setTimeout(flush, 120);
    };
    const sub = subscribeOn(ref.relay, [{ kinds: [GROUP_CHAT, GROUP_REACTION, GROUP_JOIN, GROUP_LEAVE], "#h": [ref.id], limit: 300 } as NDKFilter, { kinds: [GROUP_DELETE_EVENT], "#h": [ref.id], limit: 200 } as unknown as NDKFilter], {
      live: true,
      onEvent: (e) => void verified(e).then((ok) => { if (ok) record(e); }),
      onEose: () => setTimeout(flush, 200),
    });
    localEcho.set(key, (e) => {
      record(e);
      if (timer) clearTimeout(timer);
      flush();
    });
    return () => {
      localEcho.delete(key);
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [ref?.id, ref?.relay, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return st.key === key ? st : { messages: [], reactions: [], deletions: [], loading: true };
}

/** 送ったイベントを、リレーから戻る前に出す */
const localEcho = new Map<string, (e: NDKEvent) => void>();

async function sendToGroup(ref: GroupRef, kind: number, content: string, tags: string[][]): Promise<NDKEvent> {
  if (!ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const ev = new NDKEvent(ndk, { kind, content, tags: [["h", ref.id], ...tags] });
  await signEvent(ev);
  await publishFast(ev, { relaySet: NDKRelaySet.fromRelayUrls([ref.relay], ndk, false), timeoutMs: 12_000 });
  return ev;
}

function previousTags(recent: NDKEvent[]): string[][] {
  const ids = recent.filter((e) => e.kind === GROUP_CHAT).slice(-3).map((e) => e.id.slice(0, 8));
  return ids.length ? [["previous", ...ids]] : [];
}

export type GroupMessageOptions = {
  replyTo?: NDKEvent | null;
  attachments?: UploadedMedia[];
  /** 動画の何秒に対するコメントか。noroshi固有タグ。 */
  videoTime?: number;
  videoUrl?: string;
};

/** kind 9 の返信・Blossomメディア添付。NIP-29のhとNIP-92のimetaを保持する。 */
export async function sendGroupMessage(ref: GroupRef, text: string, recent: NDKEvent[], options: GroupMessageOptions = {}): Promise<void> {
  const clean = text.trim();
  const media = options.attachments ?? [];
  if (!clean && media.length === 0) throw new Error(t("本文か画像・動画を入れてください"));
  const tags: string[][] = previousTags(recent);
  if (options.replyTo) {
    if (!(await verified(options.replyTo))) throw new Error(t("返信先の署名を確かめられませんでした"));
    if (!recent.some((e) => e.id === options.replyTo?.id && e.kind === GROUP_CHAT)) throw new Error(t("この部屋の発言にだけ返信できます"));
    tags.push(["e", options.replyTo.id, ref.relay, "reply", options.replyTo.pubkey], ["p", options.replyTo.pubkey]);
  }
  if (options.videoTime !== undefined && Number.isFinite(options.videoTime) && options.videoTime >= 0 && options.replyTo) {
    tags.push([CUSTOM_TAGS.videoTime, String(Math.floor(options.videoTime))]);
    if (options.videoUrl && /^https:\/\//.test(options.videoUrl)) tags.push(["video", options.videoUrl]);
  }
  for (const item of media) tags.push(imetaTag(item));
  const content = [clean, ...media.map((a) => a.url)].filter(Boolean).join("\n");
  const ev = await sendToGroup(ref, GROUP_CHAT, content, tags);
  localEcho.get(groupKey(ref))?.(ev);
}

/** NIP-25。リアクションも所属するNIP-29リレーだけに送る。 */
export async function sendGroupReaction(ref: GroupRef, target: NDKEvent, recent: NDKEvent[], emoji = "+", custom?: { shortcode: string; url: string }): Promise<void> {
  if (!(await verified(target))) throw new Error(t("対象の署名を確かめられませんでした"));
  if (target.kind !== GROUP_CHAT || !recent.some((e) => e.id === target.id)) throw new Error(t("この部屋の発言にだけ反応できます"));
  const tags: string[][] = [
    ...previousTags(recent),
    ["e", target.id, ref.relay, target.pubkey],
    ["p", target.pubkey, ref.relay],
    ["k", String(target.kind)],
  ];
  // カスタム絵文字（NIP-30）：中身は :name:、画像は emoji タグ
  if (custom && emoji === `:${custom.shortcode}:` && /^https:\/\//.test(custom.url)) tags.push(["emoji", custom.shortcode, custom.url]);
  const ev = await sendToGroup(ref, GROUP_REACTION, emoji, tags);
  localEcho.get(groupKey(ref))?.(ev);
}

// ─── 管理（NIP-29 の moderation events）。送るのは管理者だけ。できるかどうかはリレーが決める ───

/** 管理の操作を送る。リレーが断ったら、リレーの言ったわけを出す */
async function moderate(ref: GroupRef, kind: number, tags: string[][], reason = ""): Promise<NDKEvent> {
  if (!ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  // tags のいちばん前は h（groupChatModel の *Tags が付ける）
  const ev = new NDKEvent(ndk, { kind, content: reason.slice(0, 280), tags });
  await signEvent(ev);
  try {
    await publishFast(ev, { relaySet: NDKRelaySet.fromRelayUrls([ref.relay], ndk, false), timeoutMs: 12_000 });
  } catch (e) {
    const why = e instanceof PublishError ? [...e.reasons.values()][0] : undefined;
    if (why) throw new Error(t("{relay} が受け付けませんでした（{reason}）", { relay: host(ref.relay), reason: why.slice(0, 160) }));
    throw e;
  }
  return ev;
}

/** ピン留めの一覧を送る（kind 9010。一覧は全部。リレーが 39005 を作り直す） */
export async function updateGroupPins(ref: GroupRef, pins: string[]): Promise<void> {
  await moderate(ref, GROUP_PIN_LIST, pinListTags(ref.id, pins));
}

/** 役を付ける（kind 9000 put-user。役がなければ、役を外してメンバーのまま） */
export async function setGroupUserRoles(ref: GroupRef, pubkey: string, roles: string[]): Promise<void> {
  await moderate(ref, GROUP_PUT_USER, putUserTags(ref.id, pubkey, roles));
}

/** 人を部屋から外す（kind 9001 remove-user） */
export async function removeGroupUser(ref: GroupRef, pubkey: string, reason = ""): Promise<void> {
  await moderate(ref, GROUP_REMOVE_USER, removeUserTags(ref.id, pubkey), reason);
}

/** 発言を消す（kind 9005 delete-event）。消した印は部屋に残り、ほかの人の画面からも隠れる */
export async function deleteGroupEvent(ref: GroupRef, eventId: string, reason = ""): Promise<NDKEvent> {
  const ev = await moderate(ref, GROUP_DELETE_EVENT, deleteEventTags(ref.id, eventId), reason);
  localEcho.get(groupKey(ref))?.(ev);
  return ev;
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
  if (!ready) throw new Error(t("一覧を読み込み中です。少し待ってからもう一度お試しください"));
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
  if (!n) throw new Error(t("部屋の名前を入れてください"));
  const id = Math.random().toString(36).slice(2, 10);
  const ref = { id, relay: norm(relay) };
  try {
    await sendToGroup(ref, GROUP_CREATE, "", []);
  } catch (e) {
    throw new Error(t("{relay} は部屋を作らせてくれませんでした（{reason}）", { relay: host(relay), reason: e instanceof Error ? e.message : String(e) }));
  }
  const meta: string[][] = [["name", n], ["about", about.trim()], [open ? "open" : "closed"], ["public"]];
  await sendToGroup(ref, GROUP_EDIT, "", meta).catch(() => undefined);
  const g: Group = { id, relay: ref.relay, name: n, about: about.trim(), isPublic: true, isOpen: open };
  await editMyGroups((tags) => [...tags, ["group", id, ref.relay, n]]);
  return g;
}

export const groupHost = host;
