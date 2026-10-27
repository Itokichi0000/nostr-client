// 人の名前から探すための名簿。フォローしている人のプロフィール（kind 0）をまとめて読み込み、
// NDK のプロフィール置き場（useUserProfilesStore）に入れておく。メンションの候補・検索・DM の宛先選びに使う
import { NDKKind, NDKSubscriptionCacheUsage, profileFromEvent, type NDKUserProfile } from "@nostr-dev-kit/ndk";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { useEffect } from "react";

import { cleanName } from "@/lib/format";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";

const CHUNK = 400;
const requested = new Set<string>();
/** 読み込んだプロフィールの作成時刻（古いものが後から届いても上書きしない） */
const seenAt = new Map<string, number>();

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

/** まだ読み込んでいない人のプロフィールを取りに行く（同じ人は 1 回だけ） */
export function preloadProfiles(pubkeys: Iterable<string>) {
  const fresh = [...pubkeys].filter((p) => !requested.has(p));
  if (fresh.length === 0) return;
  fresh.forEach((p) => requested.add(p));
  for (let i = 0; i < fresh.length; i += CHUNK) {
    ndk.subscribe(
      { kinds: [NDKKind.Metadata], authors: fresh.slice(i, i + CHUNK) },
      {
        closeOnEose: true,
        groupable: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (event) => {
          const at = event.created_at ?? 0;
          if (at < (seenAt.get(event.pubkey) ?? 0)) return;
          // NDK は署名を確かめる前に渡してくるので、確かめてから名簿に入れる
          // （偽のプロフィールで名前・アイコン・Lightning アドレスを差し替えさせない）
          void verified(event).then((ok) => {
            if (!ok || at < (seenAt.get(event.pubkey) ?? 0)) return;
            seenAt.set(event.pubkey, at);
            try {
              pendingProfiles.set(event.pubkey, profileFromEvent(event));
              if (!profileTimer) profileTimer = setTimeout(flushProfiles, PROFILE_FLUSH_MS);
            } catch {
              // 壊れたプロフィールは無視する
            }
          });
        },
      },
    );
  }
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
 * 名簿から名前・NIP-05 で探す。先に見せたい人（フォロー中など）を priority に入れると上に並ぶ
 * 前方一致 → 部分一致の順
 */
export function searchDirectory(query: string, priority: Set<string>, limit = 8): DirectoryEntry[] {
  const q = fold(query.trim().replace(/^@/, ""));
  const profiles = useUserProfilesStore.getState().profiles;
  const scored: { e: DirectoryEntry; score: number }[] = [];
  for (const [pubkey, p] of profiles) {
    const name = profileName(p);
    if (!name && !p.nip05) continue;
    const nip05 = text(p.nip05) || undefined;
    const hay = [name, text(p.name), nip05 ?? ""].map(fold);
    let score = -1;
    if (!q) score = 1;
    else if (hay.some((h) => h.startsWith(q))) score = 3;
    else if (hay.some((h) => h.includes(q))) score = 2;
    if (score < 0) continue;
    if (priority.has(pubkey)) score += 10;
    scored.push({ e: { pubkey, name: name || nip05 || pubkey.slice(0, 8), nip05 }, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name))
    .slice(0, limit)
    .map((s) => s.e);
}
