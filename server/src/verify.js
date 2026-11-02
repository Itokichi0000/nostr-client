// 署名の確かめを、NDK の覚え書きに頼らずに行う。
//
// NDK（3.0.3）は確かめた結果を「イベントの id → 結果」で 1 分覚える。署名だけを壊した写し（id と中身は本物と同じ）が
// 先に届くと「この id は偽物」と覚え、あとから届いた本物まで確かめずに捨てる。見張っているリレーのどれか 1 つが
// それを送るだけで、ほかの人の通知を止め、名前・フォロー一覧・Zap の出どころの読み込みを失敗させられた。
// ここでは購読に NDK の確かめをさせず（skipVerification）、届いた写しを 1 つずつ nostr-tools で確かめる。
// 同じ id の 2 つ目からの写しは NDK が onEventDup にしか渡さないので、そちらも見る（署名の違う写しだけ）
import { NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";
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

/**
 * 購読で届いた写しのうち、まだ確かめていない署名のものだけを通す（同じ id・同じ署名の写しは 1 回だけ）。
 * 本物を確かめた id は、それ以降の写しを通さない
 */
export function copyFilter(max = 20_000) {
  /** id → 確かめた署名（本物なら "ok"） */
  const seen = new Map();
  return (raw) => {
    if (!raw?.id || !raw?.sig) return null;
    const prev = seen.get(raw.id);
    if (prev === "ok") return null;
    if (prev?.has(raw.sig)) return null;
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
 * 決まった時間で打ち切る読み込み。署名を自分で確かめた写しだけを返す（同じ id は 1 つ）。
 * NDK の fetchEvent は、偽の写しが先に届くと本物を受け取らないので使わない
 * @returns {Promise<object[]>} 生のイベント
 */
export function fetchVerified(ndk, filter, { ms = 8000, relaySet } = {}) {
  const pass = copyFilter();
  const got = new Map();
  return new Promise((resolve) => {
    let sub = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      resolve([...got.values()]);
    };
    const take = (e) => {
      const raw = pass(rawOf(e));
      if (raw && !got.has(raw.id)) got.set(raw.id, raw);
    };
    const timer = setTimeout(finish, ms);
    timer.unref?.();
    try {
      sub = ndk.subscribe(
        filter,
        {
          closeOnEose: true,
          groupable: false,
          skipVerification: true,
          cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
          onEvent: take,
          onEventDup: take,
          onEose: finish,
        },
        relaySet,
      );
    } catch {
      finish();
    }
  });
}

/** 置き換え型（kind 0・3・10002 など）のいちばん新しいもの（同じ時刻なら id の小さいもの。NIP-01）。なければ null */
export function newest(events) {
  let best = null;
  for (const e of events) {
    if (!best || e.created_at > best.created_at || (e.created_at === best.created_at && e.id < best.id)) best = e;
  }
  return best;
}

/** 確かめた写しのうち、いちばん新しいもの */
export async function fetchLatestVerified(ndk, filter, opts) {
  return newest(await fetchVerified(ndk, filter, opts));
}
