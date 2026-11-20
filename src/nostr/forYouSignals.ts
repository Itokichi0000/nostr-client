// ホームの「おすすめ」の手がかりを集める（どこにも送らない。端末の中で点数を付けるため：lib/forYouMath.ts）。
//
// - 自分のやりとり：自分のいいね（kind 7）・返信（kind 1）・リポスト（kind 6）の相手。署名を確かめてから数える（後回しの列で）
// - いいねした投稿のタグと言葉：いいねした新しい投稿 LIKED_POSTS 件を 1 回の問い合わせで読む（数えるだけなので確かめない。名前の下に出さない）
// - フォローのフォロー：フォローの人のうち FOF_SAMPLE 人のフォロー一覧（kind 3）を読み、その中に何人から入っている人かを数える。
//   フォロー一覧は大きいので全員分は読まない（10-84 章）。人数は札（「フォローの 3 人がフォロー」）に出し、読む人も決めるので、
//   署名を確かめた一覧だけを数える（後回しの列で。偽の一覧で知らない人を「おすすめ」に入れさせない）
//
// 集めたものはメモリに覚え（やりとり 15 分・フォローのフォロー 6 時間）、フォローのフォローは端末にも置く（開き直したときにすぐ読めるように）。
// ログアウトで forgetForYou が消す（forgetAccount.ts）
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { kv } from "@/lib/kv";
import { bump, hashtagsOf, pickFollowSample, topFof, wordsOf, type AuthorAffinity } from "@/lib/forYouMath";

import { ndk } from "./ndk";
import { readRelaySet } from "./relayUse";
import { verified } from "./sigQueue";

const HEX64 = /^[0-9a-f]{64}$/;

/** 読む自分のリアクション・投稿の数 */
const MY_REACTIONS = 150;
const MY_NOTES = 80;
/** タグと言葉を読む、いいねした投稿の数 */
const LIKED_POSTS = 40;
/** フォロー一覧を読むフォローの人の数 */
const FOF_SAMPLE = 50;
/** 1 つのフォロー一覧から数える人の数 */
const FOF_PER_LIST = 2000;
/** 覚えておくフォローのフォローの人数 */
const FOF_KEEP = 400;
/** 待つ時間の上限 */
const TIMEOUT_MS = 6000;
const ACTIVITY_KEEP_MS = 15 * 60_000;
const FOF_KEEP_MS = 6 * 3600_000;
const FOF_KEY = (me: string) => `noroshi.forYou.fof.${me}`;

export type Activity = {
  authors: Map<string, AuthorAffinity>;
  likedTags: Map<string, number>;
  likedWords: Map<string, number>;
};

const EMPTY_ACTIVITY: Activity = { authors: new Map(), likedTags: new Map(), likedWords: new Map() };

const activityMemo = new Map<string, { at: number; data: Activity }>();
const fofMemo = new Map<string, { at: number; counts: Map<string, number> }>();
/** 集めている途中のもの（同じ人に同時に 2 回聞かない） */
const activityRunning = new Map<string, Promise<Activity>>();
const fofRunning = new Map<string, Promise<Map<string, number>>>();

/** ログアウト・アカウントを外すとき：覚えたものを消す */
export function forgetForYou(me: string) {
  activityMemo.delete(me);
  fofMemo.delete(me);
  deviceChecked.delete(me);
  try {
    kv.removeItem(FOF_KEY(me));
  } catch {}
}

/** 決まった時間で打ち切る購読（EOSE か時間切れで終わる） */
function collect(filters: Parameters<typeof ndk.subscribe>[0], opts: Parameters<typeof ndk.subscribe>[1]): Promise<NDKEvent[]> {
  return new Promise((resolve) => {
    const got = new Map<string, NDKEvent>();
    let sub: NDKSubscription | undefined;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      resolve([...got.values()]);
    };
    const timer = setTimeout(finish, TIMEOUT_MS);
    sub = ndk.subscribe(filters, {
      ...opts,
      closeOnEose: true,
      onEvent: (e: NDKEvent) => {
        if (!got.has(e.id)) got.set(e.id, e);
      },
      onEose: finish,
    });
  });
}

const addAffinity = (map: Map<string, AuthorAffinity>, pk: string, key: keyof AuthorAffinity, by = 1) => {
  if (!HEX64.test(pk)) return;
  if (!map.has(pk) && map.size >= 1000) return;
  const a = map.get(pk) ?? { likes: 0, reposts: 0, replies: 0 };
  a[key] += by;
  map.set(pk, a);
};

async function readActivity(me: string): Promise<Activity> {
  const mine = await collect(
    [
      { kinds: [NDKKind.Reaction], authors: [me], limit: MY_REACTIONS },
      { kinds: [NDKKind.Text, NDKKind.Repost], authors: [me], limit: MY_NOTES },
    ],
    { cacheUsage: NDKSubscriptionCacheUsage.PARALLEL },
  );
  // 自分のものとして数えるのは、署名を確かめたものだけ（急がない列で）
  const checked = await Promise.all(mine.map(async (e) => (e.pubkey === me && (await verified(e, false)) ? e : null)));
  const authors = new Map<string, AuthorAffinity>();
  const liked: { id: string; at: number }[] = [];
  for (const e of checked) {
    if (!e) continue;
    const ps = e.tags.filter((t) => t[0] === "p" && typeof t[1] === "string" && t[1] !== me).map((t) => t[1]);
    if (e.kind === NDKKind.Reaction) {
      if (e.content.trim() === "-") continue;
      // 相手はいちばん最後の p タグ・投稿はいちばん最後の e タグ（NIP-25）
      const p = ps.at(-1);
      if (p) addAffinity(authors, p, "likes");
      const target = e.tags.filter((t) => t[0] === "e" && HEX64.test(t[1] ?? "")).at(-1)?.[1];
      if (target) liked.push({ id: target, at: e.created_at ?? 0 });
    } else if (e.kind === NDKKind.Repost) {
      const p = ps.at(-1);
      if (p) addAffinity(authors, p, "reposts");
    } else if (e.tags.some((t) => t[0] === "e")) {
      // 返信：宛先の人たち（多いときは分けて数える）
      const to = [...new Set(ps)].slice(0, 5);
      for (const p of to) addAffinity(authors, p, "replies", 1 / to.length);
    }
  }
  // いいねした投稿のタグと言葉（数えるだけ。名前の下に出さない・土台にしないので確かめない）
  const likedTags = new Map<string, number>();
  const likedWords = new Map<string, number>();
  const ids = [...new Set(liked.sort((a, b) => b.at - a.at).map((l) => l.id))].slice(0, LIKED_POSTS);
  if (ids.length > 0) {
    const posts = await collect(
      { ids },
      {
        relaySet: readRelaySet("general"),
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        skipVerification: true,
        dontSaveToCache: true,
      },
    );
    for (const p of posts) {
      if (p.kind !== NDKKind.Text || p.pubkey === me) continue;
      for (const t of hashtagsOf(p.tags)) bump(likedTags, t, 1, 300);
      for (const w of wordsOf(p.content)) bump(likedWords, w, 1, 600);
    }
  }
  return { authors, likedTags, likedWords };
}

/** 自分のやりとり（15 分おぼえる）。enabled のあいだだけ集める */
export function useActivity(me: string | null, enabled: boolean): { activity: Activity; ready: boolean } {
  // 描き直しのきっかけ（覚えたものは activityMemo から読む）
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!me || !enabled) return;
    const hit = activityMemo.get(me);
    if (hit && Date.now() - hit.at < ACTIVITY_KEEP_MS) return;
    let alive = true;
    let run = activityRunning.get(me);
    if (!run) {
      run = readActivity(me)
        .catch(() => EMPTY_ACTIVITY)
        .then((data) => {
          activityMemo.set(me, { at: Date.now(), data });
          return data;
        })
        .finally(() => activityRunning.delete(me));
      activityRunning.set(me, run);
    }
    void run.then(() => {
      if (alive) setTick((n) => n + 1);
    });
    return () => {
      alive = false;
    };
  }, [me, enabled]);
  const hit = me ? activityMemo.get(me) : undefined;
  return { activity: hit?.data ?? EMPTY_ACTIVITY, ready: !!hit };
}

function loadFofFromDevice(me: string): { at: number; counts: Map<string, number> } | null {
  try {
    const raw: unknown = JSON.parse(kv.getItem(FOF_KEY(me)) ?? "null");
    if (!raw || typeof raw !== "object") return null;
    const { at, list } = raw as { at?: unknown; list?: unknown };
    if (typeof at !== "number" || !Array.isArray(list)) return null;
    const counts = new Map<string, number>();
    for (const x of list.slice(0, FOF_KEEP))
      if (Array.isArray(x) && typeof x[0] === "string" && HEX64.test(x[0]) && typeof x[1] === "number" && x[1] > 0 && x[1] < 100_000) counts.set(x[0], x[1]);
    return { at, counts };
  } catch {
    return null;
  }
}

/** 端末から読んだことのある人（なかったときも、描くたびに読み直さない） */
const deviceChecked = new Set<string>();

/** 覚えているフォローのフォロー（メモリになければ端末から読んで覚える） */
function knownFof(me: string): { at: number; counts: Map<string, number> } | undefined {
  let hit = fofMemo.get(me);
  if (!hit && !deviceChecked.has(me)) {
    deviceChecked.add(me);
    const saved = loadFofFromDevice(me);
    if (saved) {
      fofMemo.set(me, saved);
      hit = saved;
    }
  }
  return hit;
}

async function readFof(me: string, follows: string[], sample: string[]): Promise<Map<string, number>> {
  const lists = await collect(
    { kinds: [NDKKind.Contacts], authors: sample, limit: sample.length * 2 },
    {
      relaySet: readRelaySet("index"),
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      // 大きな一覧を NDK に全部確かめさせない。使う一覧（人ごとにいちばん新しいもの）だけを、下で後回しの列で確かめる
      skipVerification: true,
      skipValidation: true,
      dontSaveToCache: true,
    },
  );
  const want = new Set(sample);
  const newest = new Map<string, NDKEvent>();
  for (const e of lists) {
    if (!want.has(e.pubkey)) continue;
    const held = newest.get(e.pubkey);
    if (!held || (e.created_at ?? 0) > (held.created_at ?? 0)) newest.set(e.pubkey, e);
  }
  const followSet = new Set(follows);
  const counts = new Map<string, number>();
  for (const e of newest.values()) {
    if (!(await verified(e, false))) continue;
    const seen = new Set<string>();
    let n = 0;
    for (const t of e.tags) {
      if (n++ >= FOF_PER_LIST) break;
      const p = t[0] === "p" ? t[1] : undefined;
      if (!p || p === me || followSet.has(p) || seen.has(p) || !HEX64.test(p)) continue;
      seen.add(p);
      bump(counts, p, 1, 20_000);
    }
  }
  // 多い順に FOF_KEEP 人だけ残す
  const kept = new Map<string, number>();
  for (const pk of topFof(counts, FOF_KEEP)) kept.set(pk, counts.get(pk)!);
  return kept;
}

/**
 * フォローのフォロー（その人をフォローしている、自分のフォローの人の数）。6 時間おぼえる（端末にも置く）。enabled のあいだだけ調べる
 */
export function useFof(
  me: string | null,
  follows: ReadonlySet<string>,
  authors: ReadonlyMap<string, AuthorAffinity>,
  enabled: boolean,
): { counts: Map<string, number>; ready: boolean } {
  const [, setTick] = useState(0);
  const size = follows.size;
  useEffect(() => {
    if (!me || !enabled) return;
    const hit = knownFof(me);
    if (hit && Date.now() - hit.at < FOF_KEEP_MS) return;
    // フォローがまだ届いていなければ待つ（届いたら size が変わって、もう一度ここに来る）
    if (size === 0) return;
    let alive = true;
    let run = fofRunning.get(me);
    if (!run) {
      const list = [...follows].filter((p) => p !== me);
      run = readFof(me, list, pickFollowSample(list, authors, FOF_SAMPLE))
        .catch(() => new Map<string, number>())
        .then((counts) => {
          const at = Date.now();
          fofMemo.set(me, { at, counts });
          try {
            kv.setItem(FOF_KEY(me), JSON.stringify({ at, list: [...counts.entries()] }));
          } catch {}
          return counts;
        })
        .finally(() => fofRunning.delete(me));
      fofRunning.set(me, run);
    }
    void run.then(() => alive && setTick((n) => n + 1));
    return () => {
      alive = false;
    };
    // follows・authors の中身は size で見る（選ぶ人のためだけに使い、変わるたびに調べ直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, enabled, size]);
  const hit = me ? knownFof(me) : undefined;
  // フォローがいない人は、調べるものがないので「済んだ」
  return { counts: hit?.counts ?? EMPTY_COUNTS, ready: !!hit || (enabled && size === 0) };
}

const EMPTY_COUNTS = new Map<string, number>();
