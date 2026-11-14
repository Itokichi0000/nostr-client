// 人のプロフィール（kind 0）を、署名を確かめた本物のうちいちばん新しいものから読む。
// Zap の宛先（Lightning アドレス）と、自分宛ての Zap の受領を書いたサーバーの確かめは、ここからだけ読む。
// NDK の NDKUser.fetchProfile は、端末のキャッシュの profiles 表（署名のない写し）か、確かめていない fetchEvent の
// いちばん新しいものを返すので、偽の新しいプロフィール（lud16 だけ差し替えたもの）が 1 つ届くと、そこへ払っていた
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, NDKUser, profileFromEvent, type NDKSubscription, type NDKUserProfile } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";
import { t } from "@/i18n";

export type VerifiedProfile = { event: NDKEvent; profile: NDKUserProfile };

/** リレーが答えず、確かめたプロフィールも 1 つもなかった（「ない」とは区別する） */
export class ProfileLookupError extends Error {
  constructor() {
    super(t("プロフィールを読み込めませんでした"));
  }
}

/** 返事を待つ長さ。届いた分のうち、確かめた本物を使う */
const WAIT_MS = 6000;
/** 同時に同じ人を聞いたときは 1 つにまとめる（終わったら忘れる。続けて呼ぶたびに新しく聞く） */
const inflight = new Map<string, Promise<VerifiedProfile | null>>();

/**
 * いちばん新しい本物の kind 0。リレーが答えて見つからなければ null、何も届かずに時間切れなら ProfileLookupError。
 * 端末のキャッシュとリレーの両方から読み（PARALLEL）、届いたものを全部確かめてから選ぶ。
 * NDK の fetchEvent は届いたうちのいちばん新しい 1 つしか残さないので、偽の新しい版 1 つで本物が隠れる。
 * 同じ id で署名だけ壊した写しが先に届くと、NDK は本物を「重なり」として捨てるので、重なりも確かめる
 */
export function newestVerifiedProfile(pubkey: string, waitMs = WAIT_MS): Promise<VerifiedProfile | null> {
  const running = inflight.get(pubkey);
  if (running) return running;
  const job = load(pubkey, waitMs).finally(() => inflight.delete(pubkey));
  inflight.set(pubkey, job);
  return job;
}

function load(pubkey: string, waitMs: number): Promise<VerifiedProfile | null> {
  return new Promise((resolve, reject) => {
    const checks: Promise<NDKEvent | null>[] = [];
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const take = (event: NDKEvent) => {
      if (event.kind !== NDKKind.Metadata || event.pubkey !== pubkey) return;
      checks.push(verified(event).then((ok) => (ok ? event : null), () => null));
    };
    const finish = (answered: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      void Promise.all(checks).then((list) => {
        const best = list.filter((e): e is NDKEvent => !!e).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
        if (!best) return answered ? resolve(null) : reject(new ProfileLookupError());
        try {
          resolve({ event: best, profile: profileFromEvent(best) });
        } catch {
          // いちばん新しい本物が読めない形なら、その人のいまのプロフィールは読めない（古い版の Lightning アドレスに払わない）
          resolve(null);
        }
      });
    };
    // 端末のキャッシュだけで EOSE になると、subscribe の中（返す前）で知らせが来ることがある
    let sub: NDKSubscription | undefined;
    sub = ndk.subscribe(
      { kinds: [NDKKind.Metadata], authors: [pubkey], limit: 5 },
      {
        closeOnEose: true,
        groupable: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: take,
        onEventDup: (event, _relay, _since, _sub, fromCache) => {
          if (!fromCache) take(event instanceof NDKEvent ? event : new NDKEvent(ndk, event));
        },
        onEose: () => finish(true),
      },
    );
    if (done) sub.stop();
    else timer = setTimeout(() => finish(false), waitMs);
  });
}

type UserInternals = {
  fetchProfile: (this: NDKUser) => Promise<NDKUserProfile | null>;
  getZapInfo: (this: NDKUser) => Promise<Map<string, { lud06?: string; lud16?: string }>>;
};

/**
 * NDK の NDKUser.fetchProfile も、確かめたいちばん新しいものを返すようにする（プロフィールの置き場の取り直し・
 * NDK の中から呼ばれるもの）。見つからない・読めないときは null（NDK と同じ）
 */
(NDKUser.prototype as unknown as UserInternals).fetchProfile = async function (this: NDKUser) {
  const found = await newestVerifiedProfile(this.pubkey).catch(() => null);
  if (found) this.profile = found.profile;
  return found?.profile ?? null;
};

/**
 * NDK の Zap の宛先の読み方（getZapInfo）も同じものから。Lightning アドレスの Zap（nip57）だけを返す
 * （Cashu の Zap は使わない。NDK はそのために、確かめていない kind 10019 も取りに行っていた）
 */
(NDKUser.prototype as unknown as UserInternals).getZapInfo = async function (this: NDKUser) {
  const res = new Map<string, { lud06?: string; lud16?: string }>();
  const found = await newestVerifiedProfile(this.pubkey).catch(() => null);
  const address = lightningAddressOf(found?.profile);
  if (address) res.set("nip57", address);
  return res;
};

export type LightningAddress = { lud06?: string; lud16?: string };

/** プロフィールの Lightning アドレス（lud16・古い形の lud06）。どちらもなければ null */
export function lightningAddressOf(profile: NDKUserProfile | null | undefined): LightningAddress | null {
  const text = (v: unknown) => (typeof v === "string" && v.trim() && v.length <= 2048 ? v.trim() : undefined);
  const lud06 = text(profile?.lud06);
  const lud16 = text(profile?.lud16);
  return lud06 || lud16 ? { lud06, lud16 } : null;
}
