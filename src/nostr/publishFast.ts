// 速い公開。NDK の publish は送り先の全部のリレーの返事（または時間切れ）を待つので、
// 1 つ遅いリレーがあるだけで投稿・DM が数秒〜数十秒待たされていた。
// ここではリレーごとに送り、1 つ目が受け取った時点で返す。残りは裏で送り続け、届き方は onDelivery で知らせる
import { calculateRelaySetFromEvent, NDKRelayStatus, type NDKEvent, type NDKRelay, type NDKRelaySet } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";
import { connectNow, reconnectStale } from "./relayHealth";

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
  /** 送り先。省略すると NDK が決める（自分の書き込みリレー・返信先の人の読み込みリレーなど） */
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
  if (!event.sig) throw new Error("署名してから送ってください");
  const set = relaySet ?? (await calculateRelaySetFromEvent(ndk, event));
  const relays = [...set.relays];
  const targets = relays.map((r) => r.url);
  const ok: string[] = [];
  const failed: string[] = [];
  const reasons = new Map<string, string>();
  const report = () => onDelivery?.({ targets, ok: [...ok], failed: [...failed] });
  if (relays.length === 0) throw new PublishError("送り先のリレーがありません。設定でリレーを確かめてください", reasons, targets);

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
    // 切れているリレーは、NDK のつなぎ直しの順番を待たずに今つなぐ（NDK の publish はつながるのを待つ）
    connectNow(relay);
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
        if (stale) reconnectStale(relay);
        await attempt(relay);
      }
      ok.push(relay.url);
      ndk.subManager.seenEvent(event.id, relay);
      resolveFirst(relay.url);
    } catch (e) {
      failed.push(relay.url);
      reasons.set(relay.url, reasonOf(e));
    } finally {
      settledCount += 1;
      report();
      if (settledCount === relays.length && ok.length === 0) rejectFirst(new PublishError(explain(targets, reasons), reasons, targets));
    }
  };
  const settled = Promise.all(relays.map(one)).then(() => ({ targets, ok: [...ok], failed: [...failed] }));
  // 裏で送り続けている分の失敗は、ここで受け取る（届き方は onDelivery で知らせている）
  settled.catch(() => {});
  return { first: await first, settled };
}

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** 届かなかったわけを、わかる言葉にする */
export function explain(targets: string[], reasons: Map<string, string>): string {
  const all = [...reasons.values()].join(" ").toLowerCase();
  const where = targets.slice(0, 3).map(hostOf).join("、") + (targets.length > 3 ? ` ほか ${targets.length - 3} 個` : "");
  if (all.includes("auth")) return `リレー（${where}）が認証を求めましたが、通りませんでした`;
  if (all.includes("blocked") || all.includes("restricted") || all.includes("pay") || all.includes("pow"))
    return `リレー（${where}）に受け取りを断られました`;
  if (all.includes("timeout") || all.includes("connect")) return `リレー（${where}）に届きませんでした。通信を確かめて、もう一度お試しください`;
  return `リレー（${where}）に届きませんでした`;
}
