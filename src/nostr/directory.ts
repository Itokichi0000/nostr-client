// 人の名前から探すための名簿。フォローしている人のプロフィール（kind 0）をまとめて読み込み、
// NDK のプロフィール置き場（useUserProfilesStore）に入れておく。メンションの候補・検索・DM の宛先選びに使う
import { NDKKind, NDKRelaySet, NDKSubscriptionCacheUsage, profileFromEvent, type NDKSubscription, type NDKUserProfile } from "@nostr-dev-kit/ndk";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { useEffect } from "react";

import { cleanName } from "@/lib/format";
import { onMemoryPressure } from "@/lib/memoryTrim";
import { usePrefs } from "@/lib/prefs";

import { ndk } from "./ndk";
import { relaySetNow } from "./relayHealth";
import { relaysFor } from "./relayUse";
import { verified } from "./sigQueue";

const CHUNK = 400;
const requested = new Set<string>();
/** 読み込んだプロフィールの作成時刻（古いものが後から届いても上書きしない） */
const seenAt = new Map<string, number>();
/** requested・seenAt に覚えておく人数（一日じゅう使っても増え続けないように。古いものから忘れる。忘れても置き場の名前は残る） */
const MAX_TRACKED = 10_000;
/** 1 回の問い合わせを、返事がそろわなくても閉じる時間 */
const QUERY_TIMEOUT_MS = 15_000;

/**
 * 読み込めなかった人（問い合わせが終わってもプロフィールが届かなかった人）。間をあけて、索引のリレー
 * （purplepag.es など）にも聞き直す。前は 1 回きりで、起動直後に通信が不安定だと、その人はずっと npub のままだった
 * （Amethyst も、プロフィールが見つからなければ索引のリレーへ広げて聞き直す：UserWatcherSubAssembler.kt）
 */
const missing = new Map<string, { tries: number; at: number }>();
const RETRY_MS = [15_000, 60_000, 5 * 60_000];
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function markRequested(pubkey: string) {
  requested.delete(pubkey);
  requested.add(pubkey);
  if (requested.size > MAX_TRACKED) requested.delete(requested.values().next().value as string);
}

function markSeen(pubkey: string, at: number) {
  seenAt.delete(pubkey);
  seenAt.set(pubkey, at);
  if (seenAt.size > MAX_TRACKED) seenAt.delete(seenAt.keys().next().value as string);
  missing.delete(pubkey);
}

// メモリが足りないときは、覚えている人数を減らす（読み込んだ名前は NDK の置き場に残る）
onMemoryPressure((level) => {
  const keep = level === "hard" ? 1000 : 5000;
  while (requested.size > keep) requested.delete(requested.values().next().value as string);
  while (seenAt.size > keep) seenAt.delete(seenAt.keys().next().value as string);
});

/**
 * 届いたプロフィールは、まとめて置き場に入れる。置き場は 1 件入れるたびに全員分の Map を作り直すので、
 * フォロー数百人分を 1 件ずつ入れると、そのたびに全部の名前・アイコンが描き直されて重かった
 */
const pendingProfiles = new Map<string, NDKUserProfile>();
let profileTimer: ReturnType<typeof setTimeout> | null = null;
const PROFILE_FLUSH_MS = 150;

function flushProfiles() {
  profileTimer = null;
  if (pendingProfiles.size === 0) return;
  const batch = [...pendingProfiles];
  pendingProfiles.clear();
  const now = Math.floor(Date.now() / 1000);
  useUserProfilesStore.setState((state) => {
    const profiles = new Map(state.profiles);
    const lastFetchedAt = new Map(state.lastFetchedAt);
    for (const [pubkey, profile] of batch) {
      profiles.set(pubkey, profile);
      lastFetchedAt.set(pubkey, now);
    }
    return { profiles, lastFetchedAt };
  });
}

/** まだ読み込んでいない人のプロフィールを取りに行く（同じ人は 1 回だけ。見つからなかった人は、あとで聞き直す） */
export function preloadProfiles(pubkeys: Iterable<string>) {
  const fresh = [...pubkeys].filter((p) => !requested.has(p));
  if (fresh.length === 0) return;
  fresh.forEach(markRequested);
  for (let i = 0; i < fresh.length; i += CHUNK) queryProfiles(fresh.slice(i, i + CHUNK));
}

/** プロフィールを聞く。relaySet：聞き直すときの索引のリレー（なければ、ふだんのリレーとアウトボックス） */
function queryProfiles(authors: string[], relaySet?: NDKRelaySet) {
  const checks: Promise<unknown>[] = [];
  let done = false;
  // 端末のキャッシュだけで全部見つかると、NDK は subscribe の中で（返す前に）EOSE を知らせることがある
  let sub: NDKSubscription | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  sub = ndk.subscribe(
    { kinds: [NDKKind.Metadata], authors },
    {
      closeOnEose: true,
      groupable: false,
      // 聞き直すときは端末のキャッシュを読み直さない（1 回目に読んである）
      cacheUsage: relaySet ? NDKSubscriptionCacheUsage.ONLY_RELAY : NDKSubscriptionCacheUsage.PARALLEL,
      relaySet,
      onEvent: (event) => {
        const at = event.created_at ?? 0;
        if (at < (seenAt.get(event.pubkey) ?? 0)) return;
        // NDK は署名を確かめる前に渡してくるので、確かめてから名簿に入れる
        // （偽のプロフィールで名前・アイコン・Lightning アドレスを差し替えさせない）
        checks.push(
          verified(event).then((ok) => {
            if (!ok || at < (seenAt.get(event.pubkey) ?? 0)) return;
            markSeen(event.pubkey, at);
            try {
              pendingProfiles.set(event.pubkey, profileFromEvent(event));
              if (!profileTimer) profileTimer = setTimeout(flushProfiles, PROFILE_FLUSH_MS);
            } catch {
              // 壊れたプロフィールは無視する
            }
          }),
        );
      },
      onEose: () => finish(),
    },
  );
  if (done) sub.stop();
  else timer = setTimeout(() => finish(), QUERY_TIMEOUT_MS);
  function finish() {
    if (done) return;
    done = true;
    clearTimeout(timer);
    sub?.stop();
    // 署名を確かめ終わってから、届かなかった人を数える
    void Promise.allSettled(checks).then(() => noteMissing(authors));
  }
}

/** 届かなかった人を、間をあけて聞き直す予定に入れる（3 回まで） */
function noteMissing(authors: string[]) {
  const profiles = useUserProfilesStore.getState().profiles;
  const now = Date.now();
  for (const pk of authors) {
    if (seenAt.has(pk) || profiles.has(pk) || pendingProfiles.has(pk)) {
      missing.delete(pk);
      continue;
    }
    const tries = missing.get(pk)?.tries ?? 0;
    // あきらめた人も覚えておく（また聞き直さない）。数が増えすぎたら古いものから忘れる
    missing.delete(pk);
    missing.set(pk, { tries: tries + 1, at: tries < RETRY_MS.length ? now + RETRY_MS[tries] : Infinity });
    if (missing.size > MAX_TRACKED) missing.delete(missing.keys().next().value as string);
  }
  scheduleRetry();
}

function scheduleRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  let next = Infinity;
  for (const m of missing.values()) next = Math.min(next, m.at);
  if (!Number.isFinite(next)) return;
  retryTimer = setTimeout(retryMissing, Math.max(1000, next - Date.now()));
}

/**
 * 聞き直す先：索引のリレーと、ふだんのリレー（開発用のテストリレーのときは、テストリレーだけ）。
 * 「使うと決めたリレー」全部（DM 用リレー・NIP-29 の部屋・検索・フィードのリレーまで）には聞かない。切れていれば今つなぐ
 */
function retryRelaySet(): NDKRelaySet | undefined {
  if (usePrefs.getState().relayMode === "dev") return undefined;
  const urls = relaysFor("index");
  return urls.length > 0 ? relaySetNow(urls) : undefined;
}

function retryMissing() {
  retryTimer = null;
  const now = Date.now();
  const due: string[] = [];
  for (const [pk, m] of missing) {
    if (m.at > now) continue;
    // 聞いているあいだは、もう一度は予定に入れない（終わったら noteMissing が次を決める）
    m.at = Infinity;
    due.push(pk);
  }
  const relaySet = due.length > 0 ? retryRelaySet() : undefined;
  for (let i = 0; i < due.length; i += CHUNK) queryProfiles(due.slice(i, i + CHUNK), relaySet);
  scheduleRetry();
}

/**
 * 画面の名前・アイコン（@nostr-dev-kit/react の useProfileValue）が 1 人ずつ取りに行くのを、まとめて取るようにする。
 * 1 人ずつだと、タイムラインを開いただけで数百の問い合わせ（1 人分の REQ）をリレーに送っていた
 */
const PROFILE_BATCH_MS = 100;
let queued = new Set<string>();
let queueTimer: ReturnType<typeof setTimeout> | null = null;
type FetchProfile = (pubkey?: string, opts?: { refresh?: boolean }) => void;
const originalFetch = useUserProfilesStore.getState().fetchProfile as FetchProfile;
useUserProfilesStore.setState({
  fetchProfile: ((pubkey, opts) => {
    // 取り直しを頼まれたとき（プロフィールの画面など）は、そのまま 1 人分を取る
    if (opts?.refresh) return originalFetch(pubkey, opts);
    if (!pubkey || requested.has(pubkey) || useUserProfilesStore.getState().profiles.has(pubkey)) return;
    queued.add(pubkey);
    queueTimer ??= setTimeout(() => {
      queueTimer = null;
      const batch = queued;
      queued = new Set();
      preloadProfiles(batch);
    }, PROFILE_BATCH_MS);
  }) as FetchProfile,
});

/** フォロー中の人のプロフィールを読み込んでおく */
export function usePreloadProfiles(pubkeys: Set<string> | string[]) {
  const key = [...pubkeys].length;
  useEffect(() => {
    preloadProfiles(pubkeys);
    // 人数が変わったときだけ呼び直す（中身が同じ Set を毎回作り直されても重くならないように）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export type DirectoryEntry = { pubkey: string; name: string; nip05?: string };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function profileName(p: NDKUserProfile | undefined): string {
  // 見えない文字・向きを変える記号を取る（名前で探す・宛先を選ぶ画面に、そのまま出すため）
  return cleanName(text(p?.displayName) || text(p?.display_name) || text(p?.name));
}

/** カタカナをひらがなにそろえ、大文字小文字の違いもなくす（「ノード」でも「のーど」でも見つかるように） */
function fold(s: string): string {
  return s.toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/**
 * 名前で探すための形（プロフィールごとに 1 回だけ作る）。置き場は届いたプロフィールのものをそのまま持つので、
 * 同じプロフィールなら作り直さない。前は「@」を打つたびに、置き場の全員（iPhone は起動時に端末のキャッシュの数千人）の
 * 名前を整え直して（cleanName・fold を 3 回）いて、投稿画面が固まっていた
 */
type Indexed = { name: string; nip05?: string; hay: string[]; key: string };
const indexed = new WeakMap<NDKUserProfile, Indexed | null>();

function indexOf(p: NDKUserProfile): Indexed | null {
  const hit = indexed.get(p);
  if (hit !== undefined) return hit;
  const name = profileName(p);
  let ix: Indexed | null = null;
  if (name || p.nip05) {
    const nip05 = text(p.nip05) || undefined;
    ix = { name, nip05, hay: [name, text(p.name), nip05 ?? ""].map(fold), key: fold(name || nip05 || "") };
  }
  indexed.set(p, ix);
  return ix;
}

const foldQuery = (query: string) => fold(query.trim().replace(/^@/, ""));

/** 当たり方：前方一致 3・部分一致 2・何も打っていなければ 1・当たらなければ -1 */
function scoreOf(ix: Indexed, q: string): number {
  if (!q) return 1;
  if (ix.hay.some((h) => h.startsWith(q))) return 3;
  if (ix.hay.some((h) => h.includes(q))) return 2;
  return -1;
}

const entryOf = (pubkey: string, ix: Indexed): DirectoryEntry => ({ pubkey, name: ix.name || ix.nip05 || pubkey.slice(0, 8), nip05: ix.nip05 });

type Candidate = { pubkey: string; ix: Indexed; score: number };
const sortKey = (c: Candidate) => c.ix.key || c.pubkey.slice(0, 8);
/** a が b より上に並ぶか（点の高い順、同じ点なら名前の順。名前は整えたものをそのまま比べる：localeCompare は Hermes で遅い） */
function above(a: Candidate, b: Candidate): boolean {
  if (a.score !== b.score) return a.score > b.score;
  return sortKey(a) < sortKey(b);
}
/** 上から limit 人だけを、並べたまま持つ（当たった全員を並べ替えない） */
function insertTop(top: Candidate[], c: Candidate, limit: number) {
  let i = top.length;
  while (i > 0 && above(c, top[i - 1])) i--;
  if (i >= limit) return;
  top.splice(i, 0, c);
  if (top.length > limit) top.pop();
}

/**
 * 名簿から名前・NIP-05 で探す。先に見せたい人（フォロー中など）を priority に入れると上に並ぶ
 * 前方一致 → 部分一致の順
 */
export function searchDirectory(query: string, priority: Set<string>, limit = 8): DirectoryEntry[] {
  const q = foldQuery(query);
  const profiles = useUserProfilesStore.getState().profiles;
  const top: Candidate[] = [];
  // 先に見せたい人は、当たればほかの人より必ず上（点が 10 多い）。先にその人たちだけを見て、limit 人そろえば名簿の全員は見ない
  for (const pubkey of priority) {
    const p = profiles.get(pubkey);
    const ix = p ? indexOf(p) : null;
    if (!ix) continue;
    const score = scoreOf(ix, q);
    if (score >= 0) insertTop(top, { pubkey, ix, score: score + 10 }, limit);
  }
  if (top.length >= limit) return top.map((c) => entryOf(c.pubkey, c.ix));
  for (const [pubkey, p] of profiles) {
    if (priority.has(pubkey)) continue;
    const ix = indexOf(p);
    if (!ix) continue;
    const score = scoreOf(ix, q);
    if (score >= 0) insertTop(top, { pubkey, ix, score }, limit);
  }
  return top.map((c) => entryOf(c.pubkey, c.ix));
}

/** 決まった人たちの中から、名前・NIP-05 が当たる人だけを、渡した順に（置き場の全員は見ない。@ の候補の段に使う） */
export function matchPeople(query: string, pubkeys: readonly string[]): DirectoryEntry[] {
  const q = foldQuery(query);
  const profiles = useUserProfilesStore.getState().profiles;
  const out: DirectoryEntry[] = [];
  for (const pubkey of pubkeys) {
    const p = profiles.get(pubkey);
    const ix = p ? indexOf(p) : null;
    if (ix && scoreOf(ix, q) >= 0) out.push(entryOf(pubkey, ix));
  }
  return out;
}
