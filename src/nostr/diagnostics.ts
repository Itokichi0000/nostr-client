// 重さの記録。使っている人の端末で「何が重いのか」を数で見るためのもの（設定 →「重さの記録」）。
// 作業環境からは公開リレーにつながらず、本当の量（フォローの数・リレーの数・届くイベントの量）で起きる重さを再現できないため。
//
// 10 秒ごとに、届いたイベントの数（種類・リレーごと）・購読ごとの数・リレーの数・署名の確かめにかかった時間・
// 画面が止まった時間・画面の部品の数などを記録する。本文・公開鍵は記録しない（リレーの名前と数だけ）
import type { NDKRelay, NDKSubscription, NostrEvent } from "@nostr-dev-kit/ndk";
import { NDKSubscription as SubscriptionClass } from "@nostr-dev-kit/ndk";
import { AppState, Platform } from "react-native";

import { recentErrors } from "@/lib/crashGuard";

import { modeOf } from "./account";
import { useAlertsStore } from "./alerts";
import { dmCounters, dmQueueLength, useDmStore } from "./dm/store";
import { ndk } from "./ndk";
import { relayRefusals } from "./reconnect";
import { deadRelays } from "./relayUse";
import { verifyCounters, verifyQueueLength } from "./sigQueue";
import { composeTimeLine, publishTimeLine, recentComposeTimes, recentPublishTimes } from "./publishTimes";
import { useStatsStore } from "./stats";
import { t } from "@/i18n";

const SAMPLE_MS = 10_000;
/** 10 秒ごとの記録を、30 分ぶん残す */
const MAX_SAMPLES = 180;

export type Sample = {
  /** 開いてからの秒数 */
  t: number;
  /** 1 秒あたりの届いたイベント（重なりを含む） */
  eventsPerSec: number;
  /** 種類ごとの数（多い順に 6 つ） */
  kinds: [string, number][];
  /** リレーごとの数（多い順に 5 つ） */
  relays: [string, number][];
  /** 購読ごとの数（多い順に 5 つ。条件の形だけ） */
  subs: [string, number][];
  /** 新しく作った購読（形ごと、多い順に 5 つ） */
  created: [string, number][];
  liveSubs: number;
  poolRelays: number;
  connected: number;
  temporary: number;
  verified: number;
  verifyMs: number;
  reused: number;
  verifyQueue: number;
  /** 画面が止まった時間（ミリ秒、10 秒のうち） */
  stalledMs: number;
  /** いちばん長く止まった時間 */
  maxStallMs: number;
  /** 50ms を超える長い処理の合計（ブラウザだけ） */
  longTaskMs: number;
  /** 画面の描き直しの回数（主な部品ごと） */
  renders: [string, number][];
  domNodes: number | null;
  heapMb: number | null;
  /** 手元に持っているものの数 */
  stores: { stats: number; alerts: number; dm: number };
  /** DM：復号を待っている封筒・この 10 秒で復号した数・かかった時間（署名アプリ・拡張の返事を待つ時間を含む） */
  dm: { queue: number; decrypted: number; ms: number };
  /** ログインの方式（拡張・リモート署名・アプリ内の鍵） */
  signer: string;
  /** リレーの断り（CLOSED）のわけ（ホストとわけの頭ごと。開いてからの合計、多い順に 6 つ） */
  closed: [string, number][];
  /** NOTICE の数（ホストごと。開いてからの合計） */
  notices: [string, number][];
  /** つなぎ直したリレーに、続く購読を送り直した数（開いてからの合計） */
  replays: number;
  /** つながらないリレーとして、しばらく使っていないもの */
  dead: number;
};

const samples: Sample[] = [];
const listeners = new Set<() => void>();
const startedAt = Date.now();

let windowEvents = 0;
let byKind = new Map<number, number>();
let byRelay = new Map<string, number>();
let bySub = new Map<NDKSubscription, number>();
let createdSubs = new Map<NDKSubscription, number>();
let renderCounts = new Map<string, number>();
let stalledMs = 0;
let maxStallMs = 0;
let longTaskMs = 0;
let lastVerify = { ...verifyCounters };
let lastDm = { ...dmCounters };

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** 購読の条件の形（kind と、条件の名前・数）。中身（公開鍵・id）は出さない */
function shapeOf(sub: NDKSubscription): string {
  return sub.filters
    .map((f) => {
      const parts: string[] = [];
      if (f.kinds) parts.push(`k${f.kinds.join(",")}`);
      for (const [k, v] of Object.entries(f)) {
        if (k === "kinds" || k === "limit" || k === "since" || k === "until") continue;
        parts.push(Array.isArray(v) ? `${k}×${v.length}` : k);
      }
      return parts.join(" ");
    })
    .join(" | ")
    .concat(sub.opts?.closeOnEose ? "" : t(" (続く)"));
}

/** 主な部品の描き直しを数える（NoteRow など。描くたびに呼ぶ） */
export function countRender(name: string, key?: string) {
  // 自動の確認（scripts/e2e）：window.__noroshiRenderTally に入れ物を置いたときだけ、描き直しを名前ごとに足す。
  // key（行の投稿の id など）を渡すと、いくつの違う行を描いたかも数える（__noroshiRenderKeys。同じ行の描き直しか、たくさんの行を描いたかを見分ける）
  const g = globalThis as { __noroshiRenderTally?: Record<string, number>; __noroshiRenderKeys?: Record<string, Set<string>> };
  const tally = g.__noroshiRenderTally;
  if (tally) tally[name] = (tally[name] ?? 0) + 1;
  if (key && g.__noroshiRenderKeys) (g.__noroshiRenderKeys[name] ??= new Set()).add(key);
  if (!started) return;
  renderCounts.set(name, (renderCounts.get(name) ?? 0) + 1);
}

const top = <K>(m: Map<K, number>, n: number, label: (k: K) => string): [string, number][] => {
  const merged = new Map<string, number>();
  for (const [k, v] of m) merged.set(label(k), (merged.get(label(k)) ?? 0) + v);
  return [...merged].sort((a, b) => b[1] - a[1]).slice(0, n);
};

function sample() {
  const seconds = SAMPLE_MS / 1000;
  const pool = ndk.pool as unknown as { temporaryRelayTimers?: Map<string, unknown> };
  const doc = typeof document !== "undefined" ? document : null;
  const memory = (globalThis.performance as unknown as { memory?: { usedJSHeapSize: number } } | undefined)?.memory;
  const s: Sample = {
    t: Math.round((Date.now() - startedAt) / 1000),
    eventsPerSec: Math.round((windowEvents / seconds) * 10) / 10,
    kinds: top(byKind, 6, (k) => `kind ${k}`),
    relays: top(byRelay, 5, hostOf),
    subs: top(bySub, 5, shapeOf),
    created: top(createdSubs, 5, shapeOf),
    liveSubs: ndk.subManager.subscriptions.size,
    poolRelays: ndk.pool.relays.size,
    connected: ndk.pool.connectedRelays().length,
    temporary: pool.temporaryRelayTimers?.size ?? 0,
    verified: verifyCounters.verified - lastVerify.verified,
    verifyMs: Math.round(verifyCounters.ms - lastVerify.ms),
    reused: verifyCounters.reused - lastVerify.reused,
    verifyQueue: verifyQueueLength(),
    stalledMs: Math.round(stalledMs),
    maxStallMs: Math.round(maxStallMs),
    longTaskMs: Math.round(longTaskMs),
    renders: top(renderCounts, 6, (k) => k),
    domNodes: doc ? doc.getElementsByTagName("*").length : null,
    heapMb: memory ? Math.round(memory.usedJSHeapSize / 1048576) : null,
    stores: {
      stats: Object.keys(useStatsStore.getState().byId).length,
      alerts: Object.keys(useAlertsStore.getState().items).length,
      dm: Object.values(useDmStore.getState().byPeer).reduce((n, l) => n + l.length, 0),
    },
    dm: { queue: dmQueueLength(), decrypted: dmCounters.decrypted - lastDm.decrypted, ms: Math.round(dmCounters.decryptMs - lastDm.decryptMs) },
    signer: modeOf(ndk.signer),
    ...(() => {
      const r = relayRefusals();
      return { closed: r.closed, notices: r.notices, replays: r.replays, dead: deadRelays().length };
    })(),
  };
  samples.push(s);
  if (samples.length > MAX_SAMPLES) samples.shift();
  windowEvents = 0;
  byKind = new Map();
  byRelay = new Map();
  bySub = new Map();
  createdSubs = new Map();
  renderCounts = new Map();
  stalledMs = 0;
  maxStallMs = 0;
  longTaskMs = 0;
  lastVerify = { ...verifyCounters };
  lastDm = { ...dmCounters };
  for (const fn of [...listeners]) fn();
}

let started = false;

/** アプリを起動したら 1 回だけ呼ぶ。数えるだけなので軽い */
export function startDiagnostics() {
  if (started) return;
  started = true;

  // 届いたイベント（リレーから。重なりを含む）
  const manager = ndk.subManager as unknown as {
    dispatchEvent: (event: NostrEvent, relay?: NDKRelay, optimistic?: boolean) => void;
  };
  const dispatch = manager.dispatchEvent.bind(manager);
  manager.dispatchEvent = (event, relay, optimistic) => {
    if (relay) {
      windowEvents += 1;
      byKind.set(event.kind ?? -1, (byKind.get(event.kind ?? -1) ?? 0) + 1);
      byRelay.set(relay.url, (byRelay.get(relay.url) ?? 0) + 1);
    }
    dispatch(event, relay, optimistic);
  };

  // 新しく作った購読（同じものを何度も作り直していないか）
  const subscribe = ndk.subscribe.bind(ndk);
  ndk.subscribe = ((...args: Parameters<typeof ndk.subscribe>) => {
    const sub = subscribe(...args);
    createdSubs.set(sub, 1);
    return sub;
  }) as typeof ndk.subscribe;

  // 購読ごとに届いた数
  const proto = SubscriptionClass.prototype as unknown as { eventReceived: (this: NDKSubscription, ...a: unknown[]) => void };
  const received = proto.eventReceived;
  proto.eventReceived = function (this: NDKSubscription, ...args: unknown[]) {
    bySub.set(this, (bySub.get(this) ?? 0) + 1);
    return received.apply(this, args);
  };

  // 画面が止まった時間：250ms ごとのタイマーがどれだけ遅れたか。
  // 裏にいるあいだ（iPhone はタイマーごと止まり、ブラウザは隠れたタブのタイマーを間引く）は数えない。
  // 前は、iPhone で裏から戻ると、裏にいた時間がまるごと「止まった」に入っていた
  const TICK = 250;
  let expected = Date.now() + TICK;
  AppState.addEventListener("change", () => {
    expected = Date.now() + TICK;
  });
  setInterval(() => {
    const late = Date.now() - expected;
    if (late > 50 && AppState.currentState === "active") {
      stalledMs += late;
      maxStallMs = Math.max(maxStallMs, late);
    }
    expected = Date.now() + TICK;
  }, TICK);

  if (Platform.OS === "web" && typeof PerformanceObserver !== "undefined") {
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) longTaskMs += e.duration;
      }).observe({ type: "longtask", buffered: false });
    } catch {
      // longtask を数えられないブラウザ（Safari など）
    }
  }

  setInterval(sample, SAMPLE_MS);
  // 自動の確認（scripts/soak-outbox.mjs）からも読めるようにする
  (globalThis as { __noroshiDiagnostics?: () => string }).__noroshiDiagnostics = diagnosticsReport;
  (globalThis as { __noroshiSamples?: () => string[] }).__noroshiSamples = () => samples.map(line);
}

export function getSamples(): Sample[] {
  return samples;
}

export function onSample(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const pairs = (list: [string, number][]) => list.map(([k, v]) => `${k}=${v}`).join(", ") || "-";

function line(s: Sample): string {
  const mm = `${Math.floor(s.t / 60)}:${String(s.t % 60).padStart(2, "0")}`;
  const v = s;
  return [
    t("[{mm}] イベント {eps}/秒 · 購読 {subs} · リレー {conn}/{pool}（一時 {tmp}）", { mm, eps: v.eventsPerSec, subs: v.liveSubs, conn: v.connected, pool: v.poolRelays, tmp: v.temporary }),
    "  " +
      t("止まった {stall}ms（最長 {max}）· 長い処理 {long}ms · 署名 {n} 件 {ms}ms（使い回し {reused}・待ち {queue}）", {
        stall: v.stalledMs,
        max: v.maxStallMs,
        long: v.longTaskMs,
        n: v.verified,
        ms: v.verifyMs,
        reused: v.reused,
        queue: v.verifyQueue,
      }),
    "  " + t("部品 {dom} · メモリ {mb}MB · 反応の数 {stats} · 通知 {alerts} · DM {dm}", { dom: v.domNodes ?? "-", mb: v.heapMb ?? "-", stats: v.stores.stats, alerts: v.stores.alerts, dm: v.stores.dm }),
    "  " + t("DM の復号: 待ち {queue} · {n} 件 {ms}ms · ログイン {signer}", { queue: v.dm.queue, n: v.dm.decrypted, ms: v.dm.ms, signer: v.signer }),
    "  " + t("種類: {list}", { list: pairs(v.kinds) }),
    "  " + t("リレー: {list}", { list: pairs(v.relays) }),
    "  " + t("購読: {list}", { list: pairs(v.subs) }),
    "  " + t("新しい購読: {list}", { list: pairs(v.created) }),
    "  " + t("描き直し: {list}", { list: pairs(v.renders) }),
    "  " + t("リレーの断り: {closed} · NOTICE: {notices} · 送り直し {replays} · つながらない {dead}", { closed: pairs(v.closed), notices: pairs(v.notices), replays: v.replays, dead: v.dead }),
  ].join("\n");
}

/** コピーして送ってもらう文。最初の 1 分・その後は 1 分ごと・最後の 1 分は 10 秒ごと */
export function diagnosticsReport(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : Platform.OS;
  const picked = samples.filter((s, i) => i < 6 || i >= samples.length - 6 || s.t % 60 < 10);
  const errs = recentErrors().map((e) => `  ${new Date(e.at).toLocaleString("ja-JP")} ${e.message}${e.where ? t("（{where}）", { where: e.where }) : ""}`);
  const pubs = [...recentComposeTimes().map(composeTimeLine), ...recentPublishTimes().map(publishTimeLine)];
  return [
    t("Noroshi 重さの記録（{when}）", { when: new Date().toLocaleString("ja-JP") }),
    ua,
    ...picked.map(line),
    ...(pubs.length > 0 ? [t("投稿・リアクションを送ったときの時間（新しいものが下）:"), ...pubs] : []),
    ...(errs.length > 0 ? [t("捕まえた例外（新しいものが下）:"), ...errs] : []),
  ].join("\n");
}

export function latestLine(): string | null {
  const s = samples.at(-1);
  return s ? line(s) : null;
}
