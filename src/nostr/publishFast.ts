// 速い公開。NDK の publish は送り先の全部のリレーの返事（または時間切れ）を待つので、
// 1 つ遅いリレーがあるだけで投稿・DM が数秒〜数十秒待たされていた。
// ここではリレーごとに送り、1 つ目が受け取った時点で返す。残りは裏で送り続け、届き方は onDelivery で知らせる
import { NDKRelayStatus, type NDKEvent, type NDKRelay, type NDKRelaySet } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";
import { startPublishTime, takeSignTime } from "./publishTimes";
import { publicRelaySet } from "./publishTargets";
import { connectAllowed, connectNow, reconnectStale } from "./relayHealth";
import { callSafely, holdRelay, releaseRelay } from "./relayUse";
import { t } from "@/i18n";

export type Delivery = { targets: string[]; ok: string[]; failed: string[] };

export class PublishError extends Error {
  constructor(
    message: string,
    /** リレーごとの断られたわけ（auth-required など） */
    public reasons: Map<string, string>,
    public targets: string[],
  ) {
    super(message);
  }
}

type Options = {
  /**
   * 送り先。省略すると公開のイベントの送り先（publishTargets.ts：自分の書き込みリレー・ふだんのリレー・返信先の人の読み込みリレーなど）。
   * 自分のリレー一覧を取り直すのを待たず、DM 用リレー・部屋・検索などのリレーには送らない
   */
  relaySet?: NDKRelaySet;
  /** 1 つのリレーの返事を待つ上限 */
  timeoutMs?: number;
  /** 届き方が変わるたびに知らせる（裏で送り続けている分も） */
  onDelivery?: (d: Delivery) => void;
};

export type FastResult = {
  /** 最初に受け取ったリレー */
  first: string;
  /** 全部のリレーの返事がそろったときの結果 */
  settled: Promise<Delivery>;
};

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 署名済みのイベントを送る。1 つ目のリレーが受け取ったら返り、どのリレーにも届かなければ PublishError。
 * 送り先が 1 つもないときも PublishError
 */
export async function publishFast(event: NDKEvent, { relaySet, timeoutMs = 8000, onDelivery }: Options = {}): Promise<FastResult> {
  if (!event.sig) throw new Error(t("署名してから送ってください"));
  // 段階ごとにかかった時間を残す（重さの記録の「投稿」。publishTimes.ts）
  const timing = startPublishTime(event.kind ?? -1);
  timing.signMs = takeSignTime(event.id);
  const t0 = Date.now();
  const set = relaySet ?? publicRelaySet(event);
  timing.setMs = Date.now() - t0;
  const t1 = Date.now();
  // つながないと決めたリレー（家の中・使わないリレー・つながらないリレーなど）には送らない。NDK はそういうリレーの部品も
  // 送り先に入れることがあり（返信先・投票の relay タグなど）、送ると NDK がその場でつないでしまっていた
  const relays = [...set.relays].filter((r) => connectAllowed(r.url));
  const targets = relays.map((r) => r.url);
  const ok: string[] = [];
  const failed: string[] = [];
  const reasons = new Map<string, string>();
  const report = () => {
    timing.targets = targets.length;
    timing.ok = ok.length;
    timing.failed = failed.length;
    onDelivery?.({ targets, ok: [...ok], failed: [...failed] });
  };
  if (relays.length === 0) throw new PublishError(t("送り先のリレーがありません。設定でリレーを確かめてください"), reasons, targets);

  // 自分の画面には、リレーの返事を待たずに出す（NDK の publish と同じ）
  ndk.subManager.dispatchEvent(event.rawEvent(), undefined, true);
  report();

  let resolveFirst: (url: string) => void = () => {};
  let rejectFirst: (e: Error) => void = () => {};
  const first = new Promise<string>((resolve, reject) => {
    resolveFirst = resolve;
    rejectFirst = reject;
  });
  let settledCount = 0;
  const attempt = (relay: NDKRelay) => {
    // 切れているリレーは、NDK のつなぎ直しの順番を待たずに今つなぐ（NDK の publish はつながるのを待つ）。
    // プールから外れた部品はつながない（だれも使わない接続が残り、NDK がつなぎ直し続ける）
    if (ndk.pool.relays.get(relay.url) === relay) connectNow(relay);
    return relay.publish(event, timeoutMs);
  };
  const one = async (relay: NDKRelay) => {
    try {
      try {
        await attempt(relay);
      } catch (e) {
        // つながっているはずなのに返事がない（開いて見えるのに届かない接続）・送っている途中で切れたときだけ、
        // つなぎ直してもう 1 回だけ送る（同じイベントなので、届いていても二重にはならない）。
        // 断られた（blocked・auth など）ときと、そもそもつながらなかったリレー（もう今つなぎにいっている）は送り直さない
        const status = relay.status;
        const stale = /timeout/i.test(reasonOf(e)) && (status === NDKRelayStatus.CONNECTED || status === NDKRelayStatus.AUTHENTICATED);
        const dropped = /disconnected/i.test(reasonOf(e));
        if (!stale && !dropped) throw e;
        // 送り直すのは、いまプールにあるリレーの部品だけ。送っているあいだにプールから外れた部品（手放した DM 用リレーなど）を
        // つなぎ直すと、だれも使わない接続を NDK がつなぎ直し続けていた。外れていたら送り直さない
        const live = ndk.pool.relays.get(relay.url);
        if (!live) throw e;
        if (stale && live === relay) reconnectStale(live);
        await attempt(live);
        relay = live;
      }
      ok.push(relay.url);
      ndk.subManager.seenEvent(event.id, relay);
      if (timing.firstMs === undefined) {
        timing.firstMs = Date.now() - t1;
        timing.first = relay.url;
      }
      resolveFirst(relay.url);
    } catch (e) {
      failed.push(relay.url);
      reasons.set(relay.url, reasonOf(e));
    } finally {
      settledCount += 1;
      report();
      if (settledCount === relays.length) timing.allMs = Date.now() - t1;
      if (settledCount === relays.length && ok.length === 0) {
        timing.error = [...reasons.values()][0];
        rejectFirst(new PublishError(explain(targets, reasons), reasons, targets));
      }
    }
  };
  const settled = Promise.all(relays.map(one)).then(() => {
    // どこかに届いたのに、つながらなかった・返事がなかったリレーは覚えておき、つながったら送る（送り残し）。
    // どこにも届かなかったときは、呼んだ側が「届かなかった」を出して送り直せるようにしているので、ここでは覚えない
    // （両方から送ると、送り直した別のイベントと二重になる）
    if (ok.length > 0) {
      const owed = failed.filter((url) => retryable(reasons.get(url) ?? ""));
      if (owed.length > 0) owe(event, owed, timeoutMs, (url) => {
        const i = failed.indexOf(url);
        if (i >= 0) failed.splice(i, 1);
        reasons.delete(url);
        ok.push(url);
        report();
      });
    }
    return { targets, ok: [...ok], failed: [...failed] };
  });
  // 裏で送り続けている分の失敗は、ここで受け取る（届き方は onDelivery で知らせている）
  settled.catch(() => {});
  return { first: await first, settled };
}

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** 届かなかったわけを、わかる言葉にする */
export function explain(targets: string[], reasons: Map<string, string>): string {
  const all = [...reasons.values()].join(" ").toLowerCase();
  const where = targets.slice(0, 3).map(hostOf).join(t("、")) + (targets.length > 3 ? t(" ほか {n} 個", { n: targets.length - 3 }) : "");
  if (all.includes("auth")) return t("リレー（{where}）が認証を求めましたが、通りませんでした", { where });
  if (all.includes("blocked") || all.includes("restricted") || all.includes("pay") || all.includes("pow"))
    return t("リレー（{where}）に受け取りを断られました", { where });
  if (all.includes("timeout") || all.includes("connect")) return t("リレー（{where}）に届きませんでした。通信を確かめて、もう一度お試しください", { where });
  return t("リレー（{where}）に届きませんでした", { where });
}

// ─── 送り残し（Amethyst の PoolEventOutbox と同じ考え方） ───────────────────
// 送るときにつながっていなかった・返事がなかったリレーへは、つながったら送る（期限つき・数に上限）。
// 前は 1 回送り直してだめなら、そのリレーには二度と送らず、丘が赤いままだった（スリープ・回線の切り替えのあと）

/** 断られたのではなく、届かなかった（つながらない・返事がない・途中で切れた・間をあけてと言われた） */
const retryable = (reason: string) => {
  const r = reason.toLowerCase();
  if (/blocked|restricted|invalid|pow|auth|duplicate|pay|error:/.test(r)) return false;
  return /timeout|disconnect|not connected|connect|rate-limited/.test(r);
};

type Owed = { event: NDKEvent; relays: Set<string>; until: number; tries: Map<string, number>; timeoutMs: number; onOk: (url: string) => void };

/** 送り残しを覚えておく時間・数・1 つのリレーに送り直す回数 */
const OWED_FOR_MS = 2 * 60_000;
const MAX_OWED = 50;
const MAX_TRIES = 3;
/** 送り残しのあるリレーを、つなぎにいく間 */
const OWED_TICK_MS = 10_000;
const OWED_REASON = "outbox";

const owed = new Map<string, Owed>();
/** いま送っている送り残し（同じものを同じリレーへ同時に二度送らない） */
const inFlight = new Set<string>();
let owedTimer: ReturnType<typeof setInterval> | null = null;
let watchingReady = false;
/** 送り残しから届けた数（自動の確認・重さの記録で見る） */
let delivered = 0;

function owe(event: NDKEvent, relays: string[], timeoutMs: number, onOk: (url: string) => void) {
  const prev = owed.get(event.id);
  const entry: Owed = prev ?? { event, relays: new Set(), until: Date.now() + OWED_FOR_MS, tries: new Map(), timeoutMs, onOk };
  for (const url of relays) {
    if (entry.relays.has(url)) continue;
    // 送り終わるまでつないでおく（DM の送り先のように、送ったら手放すリレーでも、見張り番がつなぎ直すように）。
    // 読むためのリレーではないので、NDK の「使うと決めたリレー」には入れない（書き手のない続く購読が、最大 2 分ここにも広がっていた）。
    // つなぐのは、そのリレーへの送り残しが 1 つもなかったときだけ（手放すのは release で、送り残しがなくなったときの 1 回）
    if (!owesTo(url)) holdRelay(url, OWED_REASON, { explicit: false });
    entry.relays.add(url);
  }
  owed.set(event.id, entry);
  while (owed.size > MAX_OWED) drop(owed.keys().next().value as string);
  if (!watchingReady) {
    watchingReady = true;
    // NDK の知らせの聞き手・タイマーの中で投げると、iPhone ではアプリごと落ちるので外に出さない
    ndk.pool.on("relay:ready", (relay: NDKRelay) => callSafely(flush, relay.url));
    ndk.pool.on("relay:authed", (relay: NDKRelay) => {
      if (relay.status === NDKRelayStatus.AUTHENTICATED) callSafely(flush, relay.url);
    });
    (globalThis as { __noroshiOwed?: () => { owed: number; delivered: number } }).__noroshiOwed = () => ({ owed: owed.size, delivered });
  }
  owedTimer ??= setInterval(() => callSafely(tick), OWED_TICK_MS);
}

function drop(id: string) {
  const entry = owed.get(id);
  owed.delete(id);
  if (!entry) return;
  for (const url of entry.relays) release(url);
}

/** そのリレーへの送り残しがあるか */
function owesTo(url: string): boolean {
  for (const e of owed.values()) if (e.relays.has(url)) return true;
  return false;
}

/** そのリレーがほかの送り残しにも使われていなければ手放す */
function release(url: string) {
  if (!owesTo(url)) releaseRelay(url, OWED_REASON);
}

function tick() {
  const now = Date.now();
  for (const [id, entry] of [...owed]) {
    if (now > entry.until || entry.relays.size === 0) {
      drop(id);
      continue;
    }
    for (const url of entry.relays) {
      const relay = ndk.pool.relays.get(url);
      if (!relay) continue;
      if (relay.status >= NDKRelayStatus.CONNECTED) flush(url);
      else connectNow(relay);
    }
  }
  if (owed.size === 0 && owedTimer) {
    clearInterval(owedTimer);
    owedTimer = null;
  }
}

/** つながったリレーに、送り残しを送る */
function flush(url: string) {
  const relay = ndk.pool.relays.get(url);
  if (!relay || relay.status < NDKRelayStatus.CONNECTED) return;
  for (const [id, entry] of [...owed]) {
    if (!entry.relays.has(url) || Date.now() > entry.until) continue;
    const n = (entry.tries.get(url) ?? 0) + 1;
    if (n > MAX_TRIES) {
      entry.relays.delete(url);
      release(url);
      continue;
    }
    const key = `${id} ${url}`;
    if (inFlight.has(key)) continue;
    inFlight.add(key);
    entry.tries.set(url, n);
    relay
      .publish(entry.event, entry.timeoutMs)
      .finally(() => inFlight.delete(key))
      .then(() => {
        if (!entry.relays.delete(url)) return;
        delivered += 1;
        ndk.subManager.seenEvent(entry.event.id, relay);
        entry.onOk(url);
        release(url);
        if (entry.relays.size === 0) owed.delete(id);
      })
      .catch((e: unknown) => {
        // 断られたら、もう送らない
        if (retryable(reasonOf(e))) return;
        entry.relays.delete(url);
        release(url);
      });
  }
}
