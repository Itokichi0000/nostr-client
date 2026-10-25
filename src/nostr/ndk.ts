// NDK より先に読み込む（NDK が作るキャッシュの重さを直す・id を差し替えた偽物を通さない）
import "./lruFix";
import "./eventIdFix";

import NDK, { type NDKEvent, type NDKRelay } from "@nostr-dev-kit/ndk";

import { DEV_RELAY_URL, METADATA_RELAYS } from "@/config/relays";
import { usePrefs } from "@/lib/prefs";
import { isSafeRelayUrl } from "@/lib/relayUrl";
import { createCacheAdapter } from "./cache";
import { hideForged, unhideForged } from "./hidden";
import { quarantineRelay } from "./relayUse";
import { hasGenuine, markForged, setOnGenuine, verifyInSlices } from "./sigQueue";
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

/** 長く動かす確認（scripts/soak-outbox.mjs）だけ：公開の設定のまま、このパソコンのテスト用リレーにつなぐ */
const ALLOW_LOCAL_FOR_TEST = process.env.EXPO_PUBLIC_ALLOW_LOCAL_RELAYS === "1";

/**
 * 公開モードでつないでよいリレー：wss:// で、家の中・このパソコンを指さないもの（src/lib/relayUrl.ts）。
 * 人のリレー一覧やタグに ws://192.168.… を書かれても、そこにはつながない。自分で設定したリレーはそのままつなぐ
 */
function isAllowedPublicRelay(url: string): boolean {
  if (ALLOW_LOCAL_FOR_TEST && /^wss?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(url)) return true;
  return isSafeRelayUrl(url, usePrefs.getState().relays);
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
    relayConnectionFilter: dev ? isDevMachineRelay : isAllowedPublicRelay,
    clientName: "noroshi",
    // 15 分より先の時刻のイベントは受け取らない（2100 年の時刻の通知 1 つで、既読の位置がずっと先に進み、
    // 新着の数がもう増えなくなるのを防ぐ。DM の封筒の時刻はいつも過去にずらすので影響しない）
    futureTimestampGrace: 900,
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
  // 同じリレーから何度も来るなら、そのリレーはこのセッションのあいだ切る（1 回で切ると、たった 1 つのリレーしかないときに何も読めなくなる）。
  // 数えるのは違う偽物の数。NDK は届いた 1 つを、条件の合う購読ごと（ホーム・のろし・プロフィール…）に確かめて知らせるので、
  // 知らせの回数で数えると、偽物 1 つでリレーを切っていた
  const forgedFrom = new Map<string, Set<string>>();
  // 同じ id の本物の署名を確かめたことがあれば、偽物（署名だけ壊した写し）のために本物を隠さない。
  // 隠したあとで本物が届いたら戻す
  setOnGenuine(unhideForged);
  ndk.on("event:invalid-sig", (event: NDKEvent, relay?: NDKRelay) => {
    markForged(event.id, event.sig);
    if (!hasGenuine(event.id)) {
      hideForged(event.id);
      ndk.cacheAdapter?.deleteEventIds?.([event.id]);
    }
    if (!relay) return;
    const seen = forgedFrom.get(relay.url) ?? new Set<string>();
    seen.add(`${event.id}:${event.sig ?? ""}`);
    forgedFrom.set(relay.url, seen);
    if (seen.size >= FORGED_LIMIT) quarantineRelay(relay.url);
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
