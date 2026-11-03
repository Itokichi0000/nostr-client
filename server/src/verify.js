// 署名の確かめを、NDK の覚え書きに頼らずに行う。
//
// NDK（3.0.3）は確かめた結果を「イベントの id → 結果」で 1 分覚える。署名だけを壊した写し（id と中身は本物と同じ）が
// 先に届くと「この id は偽物」と覚え、あとから届いた本物まで確かめずに捨てる。見張っているリレーのどれか 1 つが
// それを送るだけで、ほかの人の通知を止め、名前・フォロー一覧・Zap の出どころの読み込みを失敗させられた。
// ここでは購読に NDK の確かめをさせず（skipVerification）、届いた写しを 1 つずつ nostr-tools で確かめる。
// 同じ id の 2 つ目からの写しは NDK が onEventDup にしか渡さないので、そちらも見る（署名の違う写しだけ）。
//
// 頼んだ条件（書いた人・kind・タグ・since / until）に合うかも、ここで確かめる。NDK（3.0.3）も配る前に同じことを
// 確かめているが（dispatchEvent）、NDK の中のふるまいに頼らない（リレーが別の人の kind 3 を返しても、
// 「公式アカウントのフォロー」として読まない）
import { NDKRelaySet, NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";
import { matchFilters } from "nostr-tools/filter";
import { verifyEvent } from "nostr-tools/pure";

/** 本物の署名のイベントか（id を中身から計算し直し、署名を確かめる。NDK の覚え書きを使わない） */
export function genuine(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || typeof raw.sig !== "string") return false;
  try {
    // nostr-tools は結果をそのオブジェクトに覚えるので、写しを渡す
    return verifyEvent({ id: raw.id, pubkey: raw.pubkey, created_at: raw.created_at, kind: raw.kind, tags: raw.tags, content: raw.content, sig: raw.sig });
  } catch {
    return false;
  }
}

/** NDK のイベント（または生のイベント）を、確かめに使う生の形にする */
export const rawOf = (e) => (typeof e?.rawEvent === "function" ? e.rawEvent() : e);

/** 頼んだ条件（1 つか配列）に合うか。条件がなければ true。形の壊れたイベントは false */
export function matches(filters, raw) {
  if (!filters) return true;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.tags) || typeof raw.created_at !== "number") return false;
  try {
    return matchFilters(Array.isArray(filters) ? filters : [filters], raw);
  } catch {
    // タグの形が壊れているもの
    return false;
  }
}

/**
 * 購読で届いた写しのうち、頼んだ条件に合い、まだ確かめていない署名のものだけを通す（同じ id・同じ署名の写しは 1 回だけ）。
 * 本物を確かめた id は、それ以降の写しを通さない。
 * - filters：頼んだ条件（since・until も見る）
 * - futureSec：今より先の時刻のものは、この秒数先までしか通さない（先の時刻に作った本物は since をいつまでも越えるので、
 *   同じイベントの覚え書きがあふれたあとに流し直されると、また通知になってしまう）
 */
export function copyFilter({ max = 20_000, filters = null, futureSec = null, now = Date.now } = {}) {
  /** id → 確かめた署名（本物なら "ok"） */
  const seen = new Map();
  return (raw) => {
    if (!raw?.id || !raw?.sig) return null;
    const prev = seen.get(raw.id);
    if (prev === "ok") return null;
    if (prev?.has(raw.sig)) return null;
    if (!matches(filters, raw)) return null;
    if (futureSec !== null && raw.created_at > Math.floor(now() / 1000) + futureSec) return null;
    const ok = genuine(raw);
    if (ok) seen.set(raw.id, "ok");
    else {
      const sigs = prev ?? new Set();
      if (sigs.size < 8) sigs.add(raw.sig);
      seen.set(raw.id, sigs);
    }
    while (seen.size > max) seen.delete(seen.keys().next().value);
    return ok ? raw : null;
  };
}

/**
 * 決まった時間で打ち切る購読。届いた写し（onEvent・onEventDup の両方）を、生の形で take に渡す。
 * relaySet を渡したときは、そのリレーから届いたものだけ（ほかのリレーの返事を混ぜない）
 * @param {(raw: object, relay: unknown) => void} take
 */
function collect(ndk, filter, { ms, relaySet, take }) {
  return new Promise((resolve) => {
    let sub = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      resolve();
    };
    const onEvent = (e, relay) => take(rawOf(e), relay);
    const timer = setTimeout(finish, ms);
    timer.unref?.();
    try {
      sub = ndk.subscribe(filter, {
        closeOnEose: true,
        groupable: false,
        skipVerification: true,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        ...(relaySet ? { relaySet, exclusiveRelay: true } : {}),
        onEvent,
        onEventDup: onEvent,
        onEose: finish,
      });
    } catch {
      finish();
    }
  });
}

/**
 * 決まった時間で打ち切る読み込み。頼んだ条件に合い、署名を自分で確かめた写しだけを返す（同じ id は 1 つ）。
 * NDK の fetchEvent は、偽の写しが先に届くと本物を受け取らないので使わない
 * @returns {Promise<object[]>} 生のイベント
 */
export async function fetchVerified(ndk, filter, { ms = 8000, relaySet } = {}) {
  const pass = copyFilter({ filters: filter });
  const got = new Map();
  await collect(ndk, filter, {
    ms,
    relaySet,
    take: (raw) => {
      const ok = pass(raw);
      if (ok && !got.has(ok.id)) got.set(ok.id, ok);
    },
  });
  return [...got.values()];
}

/**
 * たくさんあるもの（公式アカウントをフォローしている人の kind 3 など）を、新しい順に until でさかのぼって読む。
 * リレーは 1 回に返す数に上限がある（strfry は 500）ので、limit を大きくしても全部は返らない。
 * リレーごとに、そのリレーが返したいちばん古い時刻から続きを読む（ほかのリレーの返事で、続きを飛ばさない・止めさせない）。
 * そのリレーがまだ見ていないものを返さなくなったら終わり。pages 回まで
 * @returns {Promise<object[]>} 生のイベント（条件に合い、署名を確かめたもの。同じ id は 1 つ）
 */
export async function fetchPagedVerified(ndk, filter, { pages = 10, ms = 15000 } = {}) {
  // 署名の確かめは、リレーをまたいで同じ id は 1 回だけ
  const pass = copyFilter({ max: 200_000 });
  const got = new Map();
  const relays = [...(ndk.pool?.relays?.values() ?? [])];
  await Promise.all(
    relays.map(async (relay) => {
      const relaySet = new NDKRelaySet(new Set([relay]), ndk);
      /** このリレーが返した id（続きがあるかを見る） */
      const mine = new Set();
      let until = filter.until;
      for (let page = 0; page < pages; page++) {
        const pageFilter = until === undefined ? filter : { ...filter, until };
        let fresh = 0;
        let oldest = Infinity;
        await collect(ndk, pageFilter, {
          ms,
          relaySet,
          take: (raw) => {
            if (!raw?.id || !matches(pageFilter, raw)) return;
            if (!mine.has(raw.id)) {
              mine.add(raw.id);
              fresh += 1;
              oldest = Math.min(oldest, raw.created_at);
            }
            const ok = pass(raw);
            if (ok && !got.has(ok.id)) got.set(ok.id, ok);
          },
        });
        if (fresh === 0 || !Number.isFinite(oldest)) break;
        // 同じ秒のものが上限で切れていることがあるので、いちばん古い秒を含めて続きを読む（同じものは mine で数えない）
        until = oldest;
      }
    }),
  );
  return [...got.values()];
}

/** 置き換え型（kind 0・3・10002 など）のいちばん新しいもの（同じ時刻なら id の小さいもの。NIP-01）。なければ null */
export function newest(events) {
  let best = null;
  for (const e of events) {
    if (!best || e.created_at > best.created_at || (e.created_at === best.created_at && e.id < best.id)) best = e;
  }
  return best;
}

/**
 * 確かめた写しのうち、いちばん新しいもの。
 * 頼んだ条件（書いた人など）に合わないものは fetchVerified が先に除くので、別の人の新しいイベントで本物が隠れない
 */
export async function fetchLatestVerified(ndk, filter, opts) {
  return newest(await fetchVerified(ndk, filter, opts));
}
