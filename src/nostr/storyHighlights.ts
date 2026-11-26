// Kemuri のハイライト（名前つきのまとまり）：自分の Kemuri の記録から選んだものを、プロフィールに丸い表紙で並べて残す。
// - Kemuri は期限つき（NIP-40）でリレーから消えるので、残すものは期限のない投稿（kind 20・22 ＋ noroshi-highlight）として上げ直す。
//   同じ Kemuri を 2 つのまとまりに入れても、上げ直すのは 1 回だけ（端末に「Kemuri の id → 上げ直した投稿の id」を覚える）
// - まとまりは NIP-51 の set（kind 30006・d "noroshi-highlight-<乱数>"・title・image）。まとまりごとに、署名を確かめた写しのうちいちばん新しいものを使う。
//   リレーが答えなかった（時間切れ）ときは書かない（前のまとまりを消してしまうため）
// - 前の版の 1 つだけの形（d "noroshi-highlights"）は「ハイライト」として出し、本人が書くとき（聞かずに署名できるときは開いたとき）に新しい形へ移す
// - 人のプロフィールのまとまりは、開いたときに 1 回読んで 10 分おぼえる
// 形は docs/custom-events.md、タグの読み書きは storyHighlightTags.ts
import { NDKEvent, NDKSubscriptionCacheUsage, type NDKRelay, type NostrEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo } from "react";
import { create } from "zustand";

import { t } from "@/i18n";
import { kv } from "@/lib/kv";
import { useAccount } from "./account";
import { signsWithoutAsking } from "./footprints";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { signAndPublishReplaceable, signEvent } from "./signers";
import { verified } from "./sigQueue";
import { parseStory, type Story } from "./stories";
import {
  canHighlightStory,
  cleanHighlightTitle,
  frontHighlightPos,
  HIGHLIGHT_SET_KIND,
  highlightAsStoryTags,
  highlightItemKind,
  highlightItemTags,
  highlightSetTags,
  MAX_HIGHLIGHT_SETS,
  newHighlightD,
  readHighlightSet,
  sortHighlightSets,
  withHighlightId,
  type HighlightSet,
} from "./storyHighlightTags";

const FETCH_MS = 8000;
const REMEMBER_MS = 10 * 60_000;
/** 期限のないハイライトの「消える時刻」（見る画面で期限切れにしないため） */
const NEVER = 4_102_444_800;

export type LoadedSet = HighlightSet & { event: NDKEvent };
type Entry = { sets: LoadedSet[]; at: number };
const useHighlightStore = create<{ byPubkey: Record<string, Entry> }>()(() => ({ byPubkey: {} }));

export const canHighlight = (s: Story) => canHighlightStory(s);

/** その人のハイライトのまとまり（d ごとに、署名を確かめた写しのうちいちばん新しいもの）。answered：リレーが答えたか */
async function fetchSets(pubkey: string): Promise<{ sets: LoadedSet[]; answered: boolean }> {
  const copies = await new Promise<{ list: NDKEvent[]; answered: boolean }>((resolve) => {
    const got = new Map<string, NDKEvent>();
    let done = false;
    let sub: ReturnType<typeof ndk.subscribe> | undefined;
    const finish = (answered: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      resolve({ list: [...got.values()], answered });
    };
    const take = (e: NDKEvent | NostrEvent, relay?: NDKRelay) => {
      if (!e.id || got.size >= 120) return;
      const key = `${e.id}:${e.sig ?? ""}`;
      if (got.has(key)) return;
      const ev = e instanceof NDKEvent ? e : new NDKEvent(ndk, e);
      if (relay && !ev.relay) ev.relay = relay;
      got.set(key, ev);
    };
    const timer = setTimeout(() => finish(false), FETCH_MS);
    sub = ndk.subscribe(
      // 30006 はほかのアプリの写真のまとまりにも使われる。d の頭では問い合わせられないので、読んでから見分ける
      { kinds: [HIGHLIGHT_SET_KIND], authors: [pubkey], limit: 60 },
      {
        closeOnEose: true,
        groupable: false,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        // 署名だけ壊した写しが先に届いても本物を見落とさないよう、写しも受け取る（10-79 章）
        onEvent: (e, relay) => take(e, relay),
        onEventDup: (e, relay) => take(e as NDKEvent, relay),
        onEose: () => finish(true),
      },
    );
    if (done) sub.stop();
  });
  const byD = new Map<string, NDKEvent[]>();
  for (const e of copies.list) {
    if (e.pubkey !== pubkey || e.kind !== HIGHLIGHT_SET_KIND) continue;
    const set = readHighlightSet(e);
    if (!set) continue;
    byD.set(set.d, [...(byD.get(set.d) ?? []), e]);
  }
  const sets: LoadedSet[] = [];
  for (const list of byD.values()) {
    for (const e of list.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) {
      if (!(await verified(e))) continue;
      const set = readHighlightSet(e);
      if (set) sets.push({ ...set, event: e });
      break;
    }
  }
  return { sets, answered: copies.answered || sets.length > 0 };
}

function rememberSets(pubkey: string, sets: LoadedSet[]) {
  useHighlightStore.setState((s) => ({ byPubkey: { ...s.byPubkey, [pubkey]: { sets, at: Date.now() } } }));
}

function rememberOne(pubkey: string, event: NDKEvent) {
  const set = readHighlightSet(event);
  if (!set) return;
  const prev = useHighlightStore.getState().byPubkey[pubkey]?.sets ?? [];
  rememberSets(pubkey, [{ ...set, event }, ...prev.filter((x) => x.d !== set.d)]);
}

const loading = new Set<string>();
const migrating = new Set<string>();

/** 並べる順：並び順（noroshi-pos）の大きいものが先、次に新しく書き換えたものが先。中身のないものは出さない */
function shownSets(sets: LoadedSet[] | undefined): LoadedSet[] | null {
  if (!sets) return null;
  return sortHighlightSets(sets.filter((s) => s.ids.length > 0));
}

/** その人のハイライトのまとまり（読み込み中は null） */
export function useHighlightSets(pubkey: string | null | undefined, enabled = true): LoadedSet[] | null {
  const entry = useHighlightStore((s) => (pubkey && Object.hasOwn(s.byPubkey, pubkey) ? s.byPubkey[pubkey] : undefined));
  const me = useAccount((s) => s.pubkey);
  useEffect(() => {
    if (!pubkey || !enabled || loading.has(pubkey)) return;
    const prev = useHighlightStore.getState().byPubkey[pubkey];
    if (prev && Date.now() - prev.at < REMEMBER_MS) return;
    loading.add(pubkey);
    fetchSets(pubkey)
      .then(({ sets, answered }) => {
        if (answered) rememberSets(pubkey, sets);
      })
      .catch(() => {})
      .finally(() => loading.delete(pubkey));
  }, [pubkey, enabled]);
  // 自分の前の版の並びは、聞かずに署名できるときだけ、開いたときに新しい形へ移す（署名アプリの確認を、開いただけで出さない）
  const legacy = entry?.sets.find((s) => s.legacy && s.ids.length > 0);
  useEffect(() => {
    if (!legacy || !pubkey || pubkey !== me || migrating.has(pubkey) || !signsWithoutAsking()) return;
    migrating.add(pubkey);
    migrateLegacy(pubkey).catch(() => migrating.delete(pubkey));
  }, [legacy, pubkey, me]);
  return useMemo(() => shownSets(entry?.sets), [entry]);
}

/** 1 つのまとまり（読み込み中は undefined、ないときは null） */
export function useHighlightSet(pubkey: string | null | undefined, d: string | null | undefined): LoadedSet | null | undefined {
  const sets = useHighlightSets(pubkey, !!d);
  if (!sets) return undefined;
  return sets.find((s) => s.d === d) ?? null;
}

/** 書きはじめる前に、自分のまとまりを取り直す（リレーが答えなければ投げる） */
async function latestOwn(me: string): Promise<LoadedSet[]> {
  const { sets, answered } = await fetchSets(me);
  if (!answered) throw new Error(t("ハイライトを読み込めませんでした。少しあとでもう一度"));
  rememberSets(me, sets);
  return sets;
}

function requireMe(): string {
  const me = useAccount.getState().pubkey;
  if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  return me;
}

type SetPatch = { d: string; title?: string | null; image?: string | null; color?: string | null; emoji?: string | null; pos?: number | null; ids: string[] };

async function publishSet(me: string, base: LoadedSet | undefined, next: SetPatch): Promise<NDKEvent> {
  const ev = new NDKEvent(ndk, { kind: HIGHLIGHT_SET_KIND, content: "", tags: highlightSetTags(base?.event.tags, next), pubkey: me });
  await signAndPublishReplaceable(ev, (base?.event.created_at ?? 0) + 1);
  rememberOne(me, ev);
  return ev;
}

/** 前の版の 1 つだけの並びを、「ハイライト」という名前のまとまりへ移す（前の版は e タグを空にする）。新しいまとまりを返す */
async function migrateLegacyIn(me: string, sets: LoadedSet[]): Promise<LoadedSet | null> {
  const legacy = sets.find((s) => s.legacy);
  if (!legacy || legacy.ids.length === 0) return null;
  const made = await publishSet(me, undefined, { d: newHighlightD(), title: t("ハイライト"), ids: legacy.ids });
  await publishSet(me, legacy, { d: legacy.d, ids: [] });
  const set = readHighlightSet(made);
  return set ? { ...set, event: made } : null;
}

async function migrateLegacy(me: string) {
  const sets = await latestOwn(me);
  await migrateLegacyIn(me, sets);
}

// ─── Kemuri → 上げ直した投稿 ─────────────────────────

const itemsKey = (owner: string) => `noroshi.highlights.items.${owner}`;
const MAX_ITEM_MAP = 300;

function readItems(owner: string): Record<string, string> {
  try {
    const v = JSON.parse(kv.getItem(itemsKey(owner)) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** 端末に覚えた「Kemuri の id → 上げ直した投稿の id」を消す（ログアウト・アカウントを消すとき） */
export function forgetHighlightItems(owner: string) {
  kv.removeItem(itemsKey(owner));
}

/** Kemuri を、期限のない投稿として上げ直す（もう上げ直してあれば、その id） */
async function ensureItem(me: string, story: Story): Promise<string> {
  if (story.pubkey !== me || !canHighlight(story)) throw new Error(t("みんなに上げた Kemuri だけをハイライトにできます"));
  const items = readItems(me);
  const known = Object.hasOwn(items, story.id) ? items[story.id] : undefined;
  if (known && /^[0-9a-f]{64}$/.test(known)) return known;
  const ev = new NDKEvent(ndk, { kind: highlightItemKind(story), content: story.text.trim(), tags: highlightItemTags(story), pubkey: me });
  await signEvent(ev);
  await publishFast(ev);
  const next = { ...items, [story.id]: ev.id };
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ITEM_MAP))) delete next[k];
  kv.setItem(itemsKey(me), JSON.stringify(next));
  return ev.id;
}

/** その Kemuri をもう上げ直してあるか（上げ直した投稿の id） */
export function highlightItemOf(owner: string, storyId: string): string | null {
  const items = readItems(owner);
  return Object.hasOwn(items, storyId) ? items[storyId] : null;
}

// ─── 「NEW」の印（この端末で、どのまとまりのどの版まで開いたか。見る人のアカウントごと） ─────

const seenKey = (viewer: string) => `noroshi.highlights.seen.${viewer}`;
const MAX_SEEN = 300;
const useSeenStore = create<{ viewer: string | null; seen: Record<string, number> }>()(() => ({ viewer: null, seen: {} }));

function readSeen(viewer: string): Record<string, number> {
  try {
    const v = JSON.parse(kv.getItem(seenKey(viewer)) ?? "{}") as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, number> = {};
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (typeof n === "number") out[k] = n;
    return out;
  } catch {
    return {};
  }
}

/** 見る人（viewer）がこの端末で開いた版（owner:d → created_at）。読み込むまでは null（印を出さない）、開いていないものは undefined */
export function useHighlightSeen(viewer: string | null | undefined): Record<string, number> | null {
  const seen = useSeenStore((s) => (viewer && s.viewer === viewer ? s.seen : null));
  useEffect(() => {
    if (viewer && useSeenStore.getState().viewer !== viewer) useSeenStore.setState({ viewer, seen: readSeen(viewer) });
  }, [viewer]);
  return seen;
}

/** まとまりを開いたことを覚える（この版まで見た） */
export function markHighlightSeen(viewer: string | null | undefined, owner: string, d: string, createdAt: number) {
  if (!viewer || !createdAt) return;
  const state = useSeenStore.getState();
  const seen = { ...(state.viewer === viewer ? state.seen : readSeen(viewer)) };
  const key = `${owner}:${d}`;
  if ((seen[key] ?? 0) >= createdAt) {
    if (state.viewer !== viewer) useSeenStore.setState({ viewer, seen });
    return;
  }
  delete seen[key];
  seen[key] = createdAt;
  const keys = Object.keys(seen);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_SEEN))) delete seen[k];
  kv.setItem(seenKey(viewer), JSON.stringify(seen));
  useSeenStore.setState({ viewer, seen });
}

/** 端末に覚えた「開いた版」を消す（ログアウト・アカウントを消すとき） */
export function forgetHighlightSeen(viewer: string) {
  kv.removeItem(seenKey(viewer));
  if (useSeenStore.getState().viewer === viewer) useSeenStore.setState({ viewer: null, seen: {} });
}

/** 表紙にする絵（写真・動画の表紙） */
export const coverOf = (s: Pick<Story, "image" | "video">): string | undefined => (s.image && !s.image.key ? s.image.url : s.video?.poster);

// ─── 書く ─────────────────────────────────────────────

/** 新しいまとまりを作る（選んだ Kemuri を上げ直して入れる）。作ったまとまりの d を返す */
export async function createHighlight(title: string, stories: Story[], cover?: string, look?: { color?: string | null; emoji?: string | null }): Promise<string> {
  const me = requireMe();
  const name = cleanHighlightTitle(title) ?? t("ハイライト");
  if (stories.length === 0) throw new Error(t("Kemuri を 1 つ以上選んでください"));
  const sets = await latestOwn(me);
  if (sets.filter((s) => s.ids.length > 0).length >= MAX_HIGHLIGHT_SETS) throw new Error(t("ハイライトは {n} 個までです", { n: MAX_HIGHLIGHT_SETS }));
  const ids: string[] = [];
  // 新しいものを先に並べる
  for (const s of [...stories].sort((a, b) => b.createdAt - a.createdAt)) ids.push(await ensureItem(me, s));
  const d = newHighlightD();
  // 並び順を使っているときだけ、新しいものを先頭に置く（使っていなければ、新しいものが先に並ぶ）
  const shown = sets.filter((s) => s.ids.length > 0);
  const pos = shown.some((s) => (s.pos ?? 0) > 0) ? frontHighlightPos(shown) : null;
  await publishSet(me, undefined, { d, title: name, image: cover ?? stories.map(coverOf).find(Boolean) ?? null, color: look?.color ?? null, emoji: look?.emoji ?? null, pos, ids });
  return d;
}

/** あるまとまりに Kemuri を足す（先頭に） */
export async function addToHighlight(d: string, story: Story): Promise<void> {
  const me = requireMe();
  let sets = await latestOwn(me);
  let base = sets.find((s) => s.d === d);
  if (base?.legacy) {
    const moved = await migrateLegacyIn(me, sets);
    sets = useHighlightStore.getState().byPubkey[me]?.sets ?? sets;
    base = moved ?? undefined;
  }
  if (!base) throw new Error(t("このハイライトは見つかりませんでした"));
  const id = await ensureItem(me, story);
  if (base.ids[0] === id) return;
  await publishSet(me, base, { d: base.d, image: base.image ?? coverOf(story) ?? undefined, ids: withHighlightId(base.ids, id) });
}

/** 名前・表紙・中身を書き換える（add は上げ直してから先頭に足す）。中身が空になったら消す */
export async function saveHighlight(
  d: string,
  next: { title?: string; cover?: string | null; color?: string | null; emoji?: string | null; keep: string[]; add?: Story[] },
): Promise<void> {
  const me = requireMe();
  let sets = await latestOwn(me);
  let base = sets.find((s) => s.d === d);
  if (base?.legacy) {
    const moved = await migrateLegacyIn(me, sets);
    sets = useHighlightStore.getState().byPubkey[me]?.sets ?? sets;
    base = moved ?? undefined;
  }
  if (!base) throw new Error(t("このハイライトは見つかりませんでした"));
  let ids = base.ids.filter((x) => next.keep.includes(x));
  for (const s of [...(next.add ?? [])].sort((a, b) => a.createdAt - b.createdAt)) ids = withHighlightId(ids, await ensureItem(me, s));
  if (ids.length === 0) return deleteHighlight(base.d);
  const title = next.title === undefined ? undefined : (cleanHighlightTitle(next.title) ?? t("ハイライト"));
  await publishSet(me, base, { d: base.d, title, image: next.cover, color: next.color, emoji: next.emoji, ids });
}

/** プロフィールの並びの先頭に移す（署名 1 回：並び順をいまのいちばん大きい値の次にする） */
export async function moveHighlightToFront(d: string): Promise<void> {
  const me = requireMe();
  const sets = await latestOwn(me);
  const shown = sortHighlightSets(sets.filter((s) => s.ids.length > 0));
  const base = shown.find((s) => s.d === d);
  if (!base) throw new Error(t("このハイライトは見つかりませんでした"));
  if (shown[0]?.d === d) return;
  await publishSet(me, base, { d: base.d, pos: frontHighlightPos(shown.filter((s) => s.d !== d)), ids: base.ids });
}

/** まとまりから 1 つ外す（上げ直した投稿は残る）。空になったらまとまりごと消す */
export async function removeFromHighlight(d: string, itemId: string): Promise<void> {
  const me = requireMe();
  const sets = await latestOwn(me);
  const base = sets.find((s) => s.d === d);
  if (!base) throw new Error(t("このハイライトは見つかりませんでした"));
  await saveHighlight(base.d, { keep: base.ids.filter((x) => x !== itemId) });
}

/** まとまりを消す（a タグの削除と、e タグを空にした版。上げ直した投稿は残る） */
export async function deleteHighlight(d: string): Promise<void> {
  const me = requireMe();
  const sets = await latestOwn(me);
  const base = sets.find((s) => s.d === d);
  if (!base) return;
  await publishSet(me, base, { d: base.d, ids: [] });
  const del = new NDKEvent(ndk, { kind: 5, content: "", tags: [["a", `${HIGHLIGHT_SET_KIND}:${me}:${base.d}`], ["k", String(HIGHLIGHT_SET_KIND)]], pubkey: me });
  try {
    await signEvent(del);
    await publishFast(del);
  } catch {
    // 空にした版は上がっているので、削除が届かなくても並びからは消える
  }
}

/** 上げ直した投稿を、Kemuri として読む（見る画面で StoryBody に渡すため）。ハイライトでないもの・書いた人が違うものは null */
export function highlightStory(e: { id?: string; pubkey: string; created_at?: number; content: string; tags: string[][]; kind?: number } | null | undefined, owner: string): Story | null {
  if (!e || e.pubkey !== owner) return null;
  const tags = highlightAsStoryTags(e.tags);
  if (!tags) return null;
  const s = parseStory({ ...e, tags });
  return s ? { ...s, expires: NEVER, comments: "author" } : null;
}
