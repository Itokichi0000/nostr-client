// NDK より先に読み込む（NDK が作るキャッシュの重さを直す）
import "./lruFix";

import NDK, { type NDKEvent, type NDKRelay } from "@nostr-dev-kit/ndk";

import { DEV_RELAY_URL, METADATA_RELAYS } from "@/config/relays";
import { usePrefs } from "@/lib/prefs";
import { createCacheAdapter } from "./cache";
import { hideEvent } from "./hidden";
import { quarantineRelay } from "./relayUse";
import { markForged, verifyInSlices } from "./sigQueue";
// 保存したログインを起動時に作り直せるよう、署名者の種類を先に登録する
import "./signers";

/** 偽の署名のイベントをこれだけ送ってきたリレーは、このセッションのあいだ切る */
const FORGED_LIMIT = 3;

const hostOf = (url: string) => {
  try {
    return new URL(url.replace(/^ws/, "http")).hostname;
  } catch {
    return "";
  }
};

/**
 * 開発モードでつないでよいリレー：開発リレーと同じパソコンで動いているもの（ポートは問わない）。
 * 公開リレーには一切つながない。DM 用リレー（認証が要るもの）のまねなど、テスト用のリレーを横に立てられるように
 */
function isDevMachineRelay(url: string): boolean {
  const host = hostOf(url);
  return host !== "" && (host === hostOf(DEV_RELAY_URL) || host === "localhost" || host === "127.0.0.1");
}

/**
 * アプリ全体で 1 つだけの NDK。起動時の設定（リレーモード・リレー一覧）で作る。
 * リレーモードの切り替えは再起動後に反映する。
 */
function createNdk(): NDK {
  const { relayMode, relays } = usePrefs.getState();
  const dev = relayMode === "dev";

  const ndk = new NDK({
    // 開発モードではローカルのテストリレーだけに接続し、公開リレーには一切つながない。
    // NDK はこの配列をそのまま持ち、addExplicitRelay のたびに追記するので、設定の配列ではなく写しを渡す
    explicitRelayUrls: dev ? [DEV_RELAY_URL] : [...relays],
    // NIP-65（アウトボックス）: フォローしている人の書き込みリレーから読む
    enableOutboxModel: !dev,
    // 人のリレー一覧（kind 10002）を探すリレー（nostter の metadataRelays と同じ）
    outboxRelayUrls: dev ? [] : METADATA_RELAYS,
    autoConnectUserRelays: !dev,
    relayConnectionFilter: dev ? isDevMachineRelay : undefined,
    clientName: "noroshi",
    // 署名の確かめを少しずつに分ける（たくさん届いても画面が固まらないように）
    signatureVerificationFunction: verifyInSlices,
    // NDK は既定で、リレーを信用するほど確かめる割合を 1 割まで減らす。全部確かめる（後回しなので重くない）
    initialValidationRatio: 1,
    lowestValidationRatio: 1,
    // あとから足したリレー（DM 用・NIP-65 など）は、NDK の既定の計算だと割合が NaN になって一切確かめなくなる。いつも 1
    validationRatioFn: () => 1,
  });
  ndk.cacheAdapter = createCacheAdapter(ndk);
  // 偽の署名のイベント：覚えておいて使わず、一覧から隠し、端末のキャッシュからも消す。
  // 同じリレーから何度も来るなら、そのリレーはこのセッションのあいだ切る（1 回で切ると、たった 1 つのリレーしかないときに何も読めなくなる）
  const forgedFrom = new Map<string, number>();
  ndk.on("event:invalid-sig", (event: NDKEvent, relay?: NDKRelay) => {
    markForged(event.id);
    hideEvent(event.id);
    ndk.cacheAdapter?.deleteEventIds?.([event.id]);
    if (!relay) return;
    const n = (forgedFrom.get(relay.url) ?? 0) + 1;
    forgedFrom.set(relay.url, n);
    if (n >= FORGED_LIMIT) quarantineRelay(relay.url);
  });
  keepLiveTemporaryRelays(ndk);
  batchOutboxRefresh(ndk);
  return ndk;
}

/** フォローの人のリレー一覧を覚えておく時間（NDK の既定は 2 分で、そのたびに全員分を取り直していた） */
const OUTBOX_TTL_MS = 30 * 60_000;
/** リレー一覧が届いてから、購読の送り先を計算し直すまでの間（続けて届く分を 1 回にまとめる） */
const OUTBOX_REFRESH_MS = 1500;

type OutboxTracker = {
  data?: { entryExpirationTimeInMS?: number };
  on: (event: "user:relay-list-updated", fn: (pubkey: string) => void) => void;
  removeAllListeners: (event: "user:relay-list-updated") => void;
};

/**
 * NDK は、フォローの人のリレー一覧（kind 10002）が 1 つ届くたびに、その人を含む購読すべての送り先を計算し直す。
 * フォロー 500 人なら一覧が 500 届き、ホームの購読（500 人分）の計算を 500 回くり返して、画面が 5〜9 秒止まっていた。
 * しかも一覧の記録は 2 分で消えるので、そのあとまた全員分を取り直して同じことが起きていた（開いてすぐ・ときどき重い原因）。
 * 届いた一覧をまとめて、購読ごとに 1 回だけ計算し直す。一覧は 30 分覚えておく
 */
function batchOutboxRefresh(ndk: NDK) {
  const tracker = (ndk as unknown as { outboxTracker?: OutboxTracker }).outboxTracker;
  if (!tracker || typeof tracker.removeAllListeners !== "function") return;
  if (tracker.data && typeof tracker.data.entryExpirationTimeInMS === "number") tracker.data.entryExpirationTimeInMS = OUTBOX_TTL_MS;
  tracker.removeAllListeners("user:relay-list-updated");
  const updated = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  tracker.on("user:relay-list-updated", (pubkey) => {
    updated.add(pubkey);
    timer ??= setTimeout(() => {
      timer = null;
      const keys = new Set(updated);
      updated.clear();
      for (const sub of ndk.subManager.subscriptions.values()) {
        if (sub.filters.some((f) => f.authors?.some((a) => keys.has(a)))) sub.refreshRelayConnections?.();
      }
    }, OUTBOX_REFRESH_MS);
  });
}

type TemporaryPool = {
  useTemporaryRelay: (relay: NDKRelay, removeIfUnusedAfter?: number, filters?: unknown) => void;
  temporaryRelayTimers?: Map<string, ReturnType<typeof setTimeout>>;
  removeRelay: (url: string) => boolean;
};

/**
 * NDK はアウトボックス（フォローの人の書き込みリレー）でつないだリレーを「一時的なもの」として、30 秒たつと
 * 使っている購読があっても外す。ホームのタイムラインのように開いたままの購読は、そのリレーからの新着が止まり、
 * ほかの読み込みのたびにまたつないでは 30 秒で外す、をくり返していた（公開リレーで、つなぎ直しと REQ が増え続ける）。
 * 開いたままの購読（closeOnEose でないもの）が使っているあいだは外さず、使わなくなってから外す。
 * あわせて、NDK が外したあとも残していた予約の記録を消す（残ると、つなぎ直しても「一時的なもの」扱いのままになる）
 */
function keepLiveTemporaryRelays(ndk: NDK) {
  const pool = ndk.pool as unknown as TemporaryPool;
  const timers = pool.temporaryRelayTimers;
  if (!timers || typeof pool.useTemporaryRelay !== "function") return;
  const usedByLiveSub = (url: string) => {
    for (const sub of ndk.subManager.subscriptions.values()) {
      if (!sub.opts?.closeOnEose && sub.relayFilters?.has(url)) return true;
    }
    return false;
  };
  const original = pool.useTemporaryRelay.bind(pool);
  pool.useTemporaryRelay = (relay, removeIfUnusedAfter = 30_000, filters) => {
    original(relay, removeIfUnusedAfter, filters);
    const url = relay.url;
    const first = timers.get(url);
    if (first === undefined) return;
    clearTimeout(first);
    const check = () => {
      // 予約を取り消された（relayUse がアプリの持ち物にした）・ほかの予約に変わった
      if (timers.get(url) !== timer) return;
      if (usedByLiveSub(url)) {
        timer = setTimeout(check, removeIfUnusedAfter);
        timers.set(url, timer);
        return;
      }
      timers.delete(url);
      if (ndk.explicitRelayUrls?.includes(url)) return;
      pool.removeRelay(url);
    };
    let timer = setTimeout(check, removeIfUnusedAfter);
    timers.set(url, timer);
  };
}

export const ndk = createNdk();
