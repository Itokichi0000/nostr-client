// 公開のチャンネル（NIP-28）：だれでも読めて書ける、話題ごとのおしゃべりの部屋。
//   - チャンネルを作る：kind 40（content に {name, about, picture, relays} の JSON）
//   - 名前などを変える：kind 41（作った人のものだけを信じる。e タグの root でチャンネルを指す）
//   - 発言：kind 42（["e", チャンネル, リレー, "root"]、返信は ["e", 相手, リレー, "reply"] と ["p", 相手]）
//   - 自分の画面で発言を隠す：kind 43（e に発言）。人を黙らせる kind 44 は使わず、アプリのミュート（mute.ts）を使う
//   - 入っているチャンネルの一覧：kind 10005（NIP-51 の「公開のチャット」。e タグにチャンネル）
// NIP-29 の部屋とちがい、どのリレーにも置ける。チャンネルが書いているリレー（relays）には、開いただけではつながない
// （他人が選んだリレーに IP を知らせないため）。読む・書くのは、いつものリレー
import { NDKEvent, NDKKind, NDKRelaySet, NDKSubscriptionCacheUsage, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

import { DEV_RELAY_URL } from "@/config/relays";
import { searchRelayUrls } from "./searchRelays";
import { cleanName } from "@/lib/format";
import { kv } from "@/lib/kv";
import { isMediaUrl } from "@/lib/mediaUrl";
import { usePrefs } from "@/lib/prefs";
import { imetaTag, type UploadedMedia } from "@/lib/upload";
import { useAccount } from "./account";
import { fetchLatestOwn } from "./actions";
import { hideEvent } from "./hidden";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent } from "./signers";
import { t } from "@/i18n";

export const CHANNEL_CREATE = NDKKind.ChannelCreation as number; // 40
export const CHANNEL_META = NDKKind.ChannelMetadata as number; // 41
export const CHANNEL_MESSAGE = NDKKind.ChannelMessage as number; // 42
export const CHANNEL_HIDE = NDKKind.ChannelHideMessage as number; // 43
export const CHANNEL_LIST = NDKKind.PublicChatList as number; // 10005

const HEX64 = /^[0-9a-f]{64}$/;

export type Channel = {
  id: string;
  creator: string;
  name: string;
  about: string;
  picture?: string;
  /** 作ったとき */
  at: number;
  /** 名前などを変えたとき（kind 41） */
  updated: number;
};

type ChannelData = { name: string; about: string; picture?: string };

/** content の JSON を読む（形の崩れたもの・大きすぎるものは空） */
export function parseChannelData(content: string): ChannelData {
  let v: Record<string, unknown> = {};
  try {
    const c = content.trim();
    if (c.startsWith("{") && c.length <= 20_000) {
      const x: unknown = JSON.parse(c);
      if (x && typeof x === "object" && !Array.isArray(x)) v = x as Record<string, unknown>;
    }
  } catch {
    // 読めないものは空
  }
  const s = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
  const picture = s("picture");
  return {
    name: cleanName(s("name")).slice(0, 60),
    about: s("about").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, 400),
    picture: isMediaUrl(picture) ? picture : undefined,
  };
}

/** 発言・名前の変更がどのチャンネルのものか（root の印、なければ最初の e タグ） */
export function channelOf(e: { tags: string[][] }): string | null {
  const root = e.tags.find((t) => t[0] === "e" && t[3] === "root" && HEX64.test(t[1] ?? ""));
  const first = e.tags.find((t) => t[0] === "e" && HEX64.test(t[1] ?? ""));
  return (root ?? first)?.[1] ?? null;
}

/** 返信先（reply の印の e タグ。チャンネルそのものは除く） */
export function replyOf(e: NDKEvent, channelId: string): string | null {
  const t = e.tags.find((x) => x[0] === "e" && x[3] === "reply" && x[1] !== channelId && HEX64.test(x[1] ?? ""));
  return t?.[1] ?? null;
}

// ─── チャンネルの置き場（確かめたものだけ） ─────────────────

export const useChannelStore = create<{ byId: Record<string, Channel> }>()(() => ({ byId: {} }));
/** 作った人のものかまだ確かめられない、名前の変更（チャンネルの kind 40 が届いたら当てる） */
const pendingMeta = new Map<string, NDKEvent[]>();

function applyMeta(ch: Channel, meta: NDKEvent): Channel {
  if (meta.pubkey !== ch.creator || (meta.created_at ?? 0) <= ch.updated) return ch;
  const d = parseChannelData(meta.content);
  return { ...ch, name: d.name || ch.name, about: d.about, picture: d.picture, updated: meta.created_at ?? 0 };
}

export async function rememberChannelEvent(e: NDKEvent): Promise<void> {
  if (e.kind !== CHANNEL_CREATE && e.kind !== CHANNEL_META) return;
  if (!(await verified(e))) return;
  if (e.kind === CHANNEL_CREATE) {
    if (useChannelStore.getState().byId[e.id]) return;
    const d = parseChannelData(e.content);
    let ch: Channel = { id: e.id, creator: e.pubkey, name: d.name || t("名前のないチャンネル"), about: d.about, picture: d.picture, at: e.created_at ?? 0, updated: 0 };
    for (const m of pendingMeta.get(e.id) ?? []) ch = applyMeta(ch, m);
    pendingMeta.delete(e.id);
    useChannelStore.setState((s) => ({ byId: { ...s.byId, [ch.id]: ch } }));
    return;
  }
  const id = channelOf(e);
  if (!id) return;
  const ch = useChannelStore.getState().byId[id];
  if (!ch) {
    const list = pendingMeta.get(id) ?? [];
    if (list.length < 5) pendingMeta.set(id, [...list, e]);
    return;
  }
  const next = applyMeta(ch, e);
  if (next !== ch) useChannelStore.setState((s) => ({ byId: { ...s.byId, [id]: next } }));
}

const asked = new Set<string>();

/** チャンネル（kind 40）と、名前の変更（kind 41）を取りに行く */
export function loadChannels(ids: string[], force = false) {
  const fresh = ids.filter((id) => HEX64.test(id) && (force || !asked.has(id))).slice(0, 100);
  if (fresh.length === 0) return;
  fresh.forEach((id) => asked.add(id));
  ndk.subscribe(
    [
      { kinds: [CHANNEL_CREATE], ids: fresh },
      { kinds: [CHANNEL_META], "#e": fresh, limit: 200 },
    ],
    { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: (e) => void rememberChannelEvent(e) },
  );
}

export function useChannel(id: string | null): Channel | null | undefined {
  const ch = useChannelStore((s) => (id ? s.byId[id] : undefined));
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    loadChannels([id], true);
    const t = setTimeout(() => setGaveUp(id), 8000);
    return () => clearTimeout(t);
  }, [id]);
  if (!id) return null;
  return ch ?? (gaveUp === id ? null : undefined);
}

// ─── チャンネルをさがす ────────────────────────────────

export type ChannelMode = "joined" | "active" | "new" | "search";
export type ChannelItem = { channel: Channel; recent: number };

const norm = (s: string) => s.normalize("NFKC").toLowerCase();
export const channelMatches = (c: Channel, q: string) => {
  const w = norm(q.trim());
  return !w || norm(c.name).includes(w) || norm(c.about).includes(w);
};

/** チャンネルの一覧：入っているもの・にぎやかなもの（最近の発言の多い順）・新しいもの・さがす */
export function useChannelDirectory(mode: ChannelMode, query: string, joined: string[]): { items: ChannelItem[]; loading: boolean } {
  const byId = useChannelStore((s) => s.byId);
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const q = query.trim();
  const joinedKey = joined.join(",");
  const key = `${mode}:${mode === "search" ? q : ""}:${mode === "joined" ? joinedKey : ""}`;
  const [st, setSt] = useState<{ key: string; ids: string[]; recent: Record<string, number>; loading: boolean }>({ key: "", ids: [], recent: {}, loading: true });
  useEffect(() => {
    let stopped = false;
    const ids = new Set<string>();
    let recent: Record<string, number> = {};
    const subs: { stop: () => void }[] = [];
    const flush = (done: boolean) => !stopped && setSt({ key, ids: [...ids], recent, loading: !done });
    const finish = () => setTimeout(() => flush(true), 400);
    const start = setTimeout(
      () => {
        if (mode === "joined") {
          const list = joinedKey ? joinedKey.split(",") : [];
          list.forEach((id) => ids.add(id));
          loadChannels(list);
          flush(true);
        } else if (mode === "new") {
          subs.push(
            ndk.subscribe(
              { kinds: [CHANNEL_CREATE], limit: 60 },
              {
                closeOnEose: true,
                cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
                onEvent: (e) => {
                  ids.add(e.id);
                  void rememberChannelEvent(e);
                },
                onEose: () => {
                  // 新しく作られたチャンネルの名前の変更も読む
                  loadChannels([...ids]);
                  finish();
                },
              },
            ),
          );
        } else if (mode === "active") {
          // 最近 3 日の発言を数える（数えるだけなので、確かめず端末にも残さない）
          const count = new Map<string, Set<string>>();
          subs.push(
            ndk.subscribe(
              { kinds: [CHANNEL_MESSAGE], since: Math.floor(Date.now() / 1000) - 3 * 86400, limit: 500 },
              {
                closeOnEose: true,
                skipVerification: true,
                dontSaveToCache: true,
                cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
                onEvent: (e) => {
                  const id = channelOf(e);
                  if (!id) return;
                  const set = count.get(id) ?? new Set<string>();
                  if (set.size < 1000) set.add(e.id);
                  count.set(id, set);
                },
                onEose: () => {
                  const top = [...count].sort((a, b) => b[1].size - a[1].size).slice(0, 30);
                  recent = Object.fromEntries(top.map(([id, s]) => [id, s.size]));
                  top.forEach(([id]) => ids.add(id));
                  loadChannels(top.map(([id]) => id));
                  flush(false);
                  finish();
                },
              },
            ),
          );
        } else if (mode === "search") {
          if (!q) return flush(true);
          for (const c of Object.values(useChannelStore.getState().byId)) if (channelMatches(c, q)) ids.add(c.id);
          flush(false);
          subs.push(
            ndk.subscribe(
              { kinds: [CHANNEL_CREATE, CHANNEL_META], search: q, limit: 50 } as NDKFilter,
              {
                closeOnEose: true,
                cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
                relaySet: NDKRelaySet.fromRelayUrls(devMode ? [DEV_RELAY_URL] : searchRelayUrls(), ndk),
                onEvent: (e) => {
                  const id = e.kind === CHANNEL_CREATE ? e.id : channelOf(e);
                  if (!id) return;
                  ids.add(id);
                  void rememberChannelEvent(e);
                },
                onEose: () => {
                  loadChannels([...ids]);
                  finish();
                },
              },
            ),
          );
        }
      },
      mode === "search" ? 450 : 0,
    );
    const stop = setTimeout(() => flush(true), 9000);
    return () => {
      stopped = true;
      clearTimeout(start);
      clearTimeout(stop);
      subs.forEach((s) => s.stop());
    };
    // key に mode・q・joined が入っている
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, devMode]);
  const cur = st.key === key ? st : { ids: [] as string[], recent: {} as Record<string, number>, loading: true };
  const items = useMemo(() => {
    const out: ChannelItem[] = [];
    for (const id of cur.ids) {
      const channel = byId[id];
      if (!channel) continue;
      if (mode === "search" && !channelMatches(channel, q)) continue;
      out.push({ channel, recent: cur.recent[id] ?? 0 });
    }
    if (mode === "active") return out.sort((a, b) => b.recent - a.recent);
    if (mode === "joined") return out;
    return out.sort((a, b) => b.channel.at - a.channel.at);
  }, [cur.ids, cur.recent, byId, mode, q]);
  return { items, loading: cur.loading };
}

// ─── 発言 ─────────────────────────────────────────────

/** チャンネルの発言（古い順、300 件まで）。署名を確かめ、このチャンネルの発言だけを残す。自分が隠した発言（kind 43）は出さない */
export function useChannelMessages(id: string | null): { messages: NDKEvent[]; loading: boolean } {
  const me = useAccount((s) => s.pubkey);
  const [st, setSt] = useState<{ id: string; messages: NDKEvent[]; loading: boolean }>({ id: "", messages: [], loading: true });
  useEffect(() => {
    if (!id) return;
    const byId = new Map<string, NDKEvent>();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = (loading = false) => {
      timer = null;
      if (stopped) return;
      const messages = [...byId.values()].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)).slice(-300);
      setSt({ id, messages, loading });
    };
    const record = (e: NDKEvent) => {
      if (byId.has(e.id)) return;
      byId.set(e.id, e);
      timer ??= setTimeout(flush, 120);
    };
    const sub = ndk.subscribe(
      { kinds: [CHANNEL_MESSAGE], "#e": [id], limit: 200 },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) => {
          if (e.kind !== CHANNEL_MESSAGE || channelOf(e) !== id || byId.has(e.id)) return;
          void verified(e).then((ok) => {
            if (ok && !stopped) record(e);
          });
        },
        onEose: () => setTimeout(() => flush(false), 200),
      },
    );
    // 自分が前に隠した発言
    const hides = me
      ? ndk.subscribe(
          { kinds: [CHANNEL_HIDE], authors: [me], limit: 300 },
          {
            closeOnEose: true,
            cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
            onEvent: (e) =>
              void verified(e).then((ok) => {
                if (!ok || e.pubkey !== me) return;
                for (const t of e.tags) if (t[0] === "e" && HEX64.test(t[1] ?? "")) hideEvent(t[1]);
              }),
          },
        )
      : null;
    localEcho.set(id, (e) => {
      record(e);
      if (timer) clearTimeout(timer);
      flush();
    });
    const t = setTimeout(() => flush(false), 8000);
    return () => {
      stopped = true;
      clearTimeout(t);
      if (timer) clearTimeout(timer);
      localEcho.delete(id);
      sub.stop();
      hides?.stop();
    };
  }, [id, me]);
  return st.id === id ? st : { messages: [], loading: true };
}

/** 送った発言を、リレーから戻る前に出す */
const localEcho = new Map<string, (e: NDKEvent) => void>();

const relayHint = () => (usePrefs.getState().relayMode === "dev" ? DEV_RELAY_URL : "");

/** 発言する（返信・画像の添付も）。いつものリレーに送る */
export async function sendChannelMessage(channel: Channel, text: string, opts: { replyTo?: NDKEvent | null; attachments?: UploadedMedia[] } = {}) {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると書けます"));
  const clean = text.trim();
  const media = opts.attachments ?? [];
  if (!clean && media.length === 0) throw new Error(t("ひとことか画像を入れてください"));
  const hint = relayHint();
  const tags: string[][] = [["e", channel.id, hint, "root"]];
  if (opts.replyTo) {
    if (!(await verified(opts.replyTo)) || channelOf(opts.replyTo) !== channel.id) throw new Error(t("このチャンネルの発言にだけ返信できます"));
    tags.push(["e", opts.replyTo.id, hint, "reply"], ["p", opts.replyTo.pubkey, hint]);
  }
  for (const m of media) tags.push(imetaTag(m));
  const content = [clean, ...media.map((m) => m.url)].filter(Boolean).join("\n");
  const ev = new NDKEvent(ndk, { kind: CHANNEL_MESSAGE, content: content.slice(0, 12_000), tags, pubkey: me });
  await signEvent(ev);
  await publishFast(ev);
  localEcho.get(channel.id)?.(ev);
}

/** 自分の画面で発言を隠す（kind 43。ほかのクライアントでも、その人には隠れる） */
export async function hideChannelMessage(message: NDKEvent) {
  const me = useAccount.getState().pubkey;
  hideEvent(message.id);
  if (!me || !ndk.signer) return;
  const ev = new NDKEvent(ndk, { kind: CHANNEL_HIDE, content: JSON.stringify({ reason: "" }), tags: [["e", message.id]], pubkey: me });
  await signEvent(ev);
  await publishFast(ev);
}

/** チャンネルを作る（作ったら入っている一覧にも入れる） */
export async function createChannel(name: string, about: string, picture?: string): Promise<Channel> {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると作れます"));
  const n = name.trim().slice(0, 60);
  if (!n) throw new Error(t("チャンネルの名前を入れてください"));
  const data: Record<string, unknown> = { name: n, about: about.trim().slice(0, 400), relays: [] };
  if (picture && isMediaUrl(picture)) data.picture = picture;
  const ev = new NDKEvent(ndk, { kind: CHANNEL_CREATE, content: JSON.stringify(data), tags: [], pubkey: me });
  await signEvent(ev);
  await publishFast(ev);
  await rememberChannelEvent(ev);
  const ch = useChannelStore.getState().byId[ev.id];
  if (!ch) throw new Error(t("チャンネルを作れませんでした"));
  await setChannelJoined(ch.id, true).catch(() => undefined);
  return ch;
}

/** 名前と説明を変える（作った人だけ。kind 41） */
export async function editChannel(channel: Channel, name: string, about: string) {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer || me !== channel.creator) throw new Error(t("作った人だけが変えられます"));
  const n = name.trim().slice(0, 60);
  if (!n) throw new Error(t("チャンネルの名前を入れてください"));
  const data: Record<string, unknown> = { name: n, about: about.trim().slice(0, 400), relays: [] };
  if (channel.picture) data.picture = channel.picture;
  const ev = new NDKEvent(ndk, { kind: CHANNEL_META, content: JSON.stringify(data), tags: [["e", channel.id, relayHint(), "root"]], pubkey: me });
  await signEvent(ev);
  await publishFast(ev);
  await rememberChannelEvent(ev);
}

// ─── 入っているチャンネル（kind 10005） ─────────────────────

type MyChannels = { owner: string | null; ids: string[]; event: NDKEvent | null; ready: boolean };
export const useMyChannels = create<MyChannels>()(() => ({ owner: null, ids: [], event: null, ready: false }));

const localKey = (me: string) => `noroshi.channels.${me}`;

function readLocal(me: string): string[] {
  try {
    const v: unknown = JSON.parse(kv.getItem(localKey(me)) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && HEX64.test(x)).slice(0, 300) : [];
  } catch {
    return [];
  }
}

/** ログアウト・アカウントを消すとき：端末に覚えた、入っているチャンネルを消す */
export function forgetChannels(me: string) {
  try {
    kv.removeItem(localKey(me));
  } catch {}
  if (useMyChannels.getState().owner === me) useMyChannels.setState({ owner: null, ids: [], event: null, ready: false });
}

/** 端末に覚えた、入っているチャンネル（画面を開いた最初の描画で使う） */
export const localJoined = (me: string | null) => (me ? readLocal(me) : []);

function writeLocal(me: string, ids: string[]) {
  try {
    kv.setItem(localKey(me), JSON.stringify(ids.slice(0, 300)));
  } catch {}
}

const idsOf = (e: NDKEvent) => [...new Set(e.tags.filter((t) => t[0] === "e" && HEX64.test(t[1] ?? "")).map((t) => t[1]))];

/** 自分の一覧を読む（画面が開いているあいだ）。端末に覚えたものから、すぐ出す */
export function useWatchMyChannels(owner: string | null) {
  useEffect(() => {
    if (!owner) return;
    if (useMyChannels.getState().owner !== owner) useMyChannels.setState({ owner, ids: readLocal(owner), event: null, ready: false });
    const sub = ndk.subscribe(
      { kinds: [CHANNEL_LIST], authors: [owner] },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) =>
          void verified(e).then((ok) => {
            const cur = useMyChannels.getState();
            if (!ok || e.pubkey !== owner || cur.owner !== owner) return;
            if (cur.event && (cur.event.created_at ?? 0) >= (e.created_at ?? 0)) return;
            const ids = idsOf(e);
            writeLocal(owner, ids);
            useMyChannels.setState({ ids, event: e });
          }),
        onEose: () => useMyChannels.getState().owner === owner && useMyChannels.setState({ ready: true }),
      },
    );
    const t = setTimeout(() => useMyChannels.getState().owner === owner && useMyChannels.setState({ ready: true }), 6000);
    return () => {
      clearTimeout(t);
      sub.stop();
    };
  }, [owner]);
}

let joinQueue: Promise<unknown> = Promise.resolve();

/** チャンネルに入る・出る（kind 10005 の e タグ。いちばん新しい本物を土台にする） */
export function setChannelJoined(id: string, on: boolean): Promise<void> {
  const run = joinQueue
    .catch(() => {})
    .then(async () => {
      const me = useAccount.getState().pubkey;
      if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
      const latest = await fetchLatestOwn(CHANNEL_LIST, me);
      const cur = useMyChannels.getState();
      const base = latest.event ?? (cur.owner === me ? cur.event : null) ?? null;
      if (!latest.answered && !base && cur.owner === me && !cur.ready) throw new Error(t("一覧を読み込み中です。少し待ってからもう一度お試しください"));
      const tags = (base?.tags ?? []).map((t) => [...t]).filter((t) => !(t[0] === "e" && t[1] === id));
      if (on) tags.push(["e", id]);
      const ev = new NDKEvent(ndk, { kind: CHANNEL_LIST, content: base?.content ?? "", tags, pubkey: me });
      await signAndPublishReplaceable(ev, (base?.created_at ?? 0) + 1);
      if (useAccount.getState().pubkey !== me) return;
      const ids = idsOf(ev);
      writeLocal(me, ids);
      useMyChannels.setState({ owner: me, ids, event: ev });
    });
  joinQueue = run;
  return run;
}
