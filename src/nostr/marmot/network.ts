// Marmot（marmot-ts）に渡すリレーの窓口。通信は NDK と、このアプリの決まり（publishFast・relayUse・relayHealth）に任せる。
//   ・publish … グループのメッセージ（kind 445）はグループのリレーへ、鍵パッケージ（kind 30443）は自分の書き込みリレーへ。
//     招待（kind 1059 の封筒）は、DM と同じ道（相手の DM 用リレー。認証を求められたら答える）で送る
//   ・request … 1 回きりの問い合わせ。返事がない・つながらないときは空を返さずに失敗させる
//     （marmot-ts は「空＝そのリレーにはもうない」と覚えるので、失敗を空にすると読み残す）
//   ・subscription … 続く購読。リレーはつないだままにする
// 署名は marmot-ts が自分で確かめる（NDK には確かめさせない）。同じ id で署名の違う写しも渡す
// （署名だけ壊した写しが先に届いても、本物を読めるように。10-79 章）
import { NDKEvent, NDKRelaySet, NDKRelayStatus, NDKSubscriptionCacheUsage, normalizeRelayUrl, type NDKFilter, type NDKSubscription, type NostrEvent } from "@nostr-dev-kit/ndk";
import type { NostrNetworkInterface, PublishResponse } from "@internet-privacy/marmot-ts/client";

import { inboxRelayUrls, publishWrapToInbox } from "../dm/store";
import { ndk } from "../ndk";
import { publishFast, PublishError } from "../publishFast";
import { catchUpSubs } from "../reconnect";
import { connectAllowed, relaySetNow } from "../relayHealth";
import { holdRelay, releaseRelay } from "../relayUse";
import type { Gate } from "./gate";
import { t } from "@/i18n";

const GIFT_WRAP = 1059;
const GROUP_EVENT = 445;
/** 1 つのリレーの返事を待つ上限 */
const PUBLISH_TIMEOUT_MS = 10_000;
/** 問い合わせ：つながるのを待つ上限・返事（EOSE）を待つ上限 */
const CONNECT_WAIT_MS = 8000;
const REQUEST_WAIT_MS = 15_000;
/** 1 回の問い合わせで受け取る数の上限（limit を無視するリレーに、メモリを使い切らせない） */
const MAX_REQUEST_EVENTS = 2000;

type Filter = Parameters<NostrNetworkInterface["request"]>[1];
type RawEvent = Parameters<NostrNetworkInterface["publish"]>[1];

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};

/** つないでよいリレーだけ（家の中・使わないと決めたリレーなどを除く）。もとの書き方も覚えておく */
function usable(relays: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const given of relays) {
    const url = norm(given);
    if (!out.has(url) && connectAllowed(url)) out.set(url, given);
  }
  return out;
}

const filtersOf = (filters: Filter): NDKFilter[] => (Array.isArray(filters) ? filters : [filters]) as NDKFilter[];
const rawOf = (e: NDKEvent | NostrEvent): RawEvent => (e instanceof NDKEvent ? e.rawEvent() : e) as RawEvent;

const live = new Set<NDKSubscription>();

const KEY_PACKAGE_KIND = 30443;
/**
 * 鍵パッケージ（kind 30443）を送った結果。marmot-ts は送った結果を見ずに「出した」とするので、
 * どのリレーにも受け取ってもらえなかったのに「出した」になり、次からは同じものを使い回して出し直さなかった
 */
let keyPackageSend: { ok: boolean; reason?: string } | null = null;
export function resetKeyPackageSend() {
  keyPackageSend = null;
}
export function takeKeyPackageSend() {
  const r = keyPackageSend;
  keyPackageSend = null;
  return r;
}
function noted(kind: number, out: Record<string, PublishResponse>) {
  if (kind === KEY_PACKAGE_KIND) {
    const results = Object.values(out);
    keyPackageSend = results.some((r) => r.ok) ? { ok: true } : { ok: false, reason: results.map((r) => r.message).find(Boolean) ?? t("つなげるリレーがありません") };
  }
  return out;
}

/** 裏から戻ったとき：続く購読を、最後に聞こえたところから聞き直す */
export function catchUpMarmotSubs() {
  catchUpSubs(live);
}

function waitConnected(set: NDKRelaySet): Promise<boolean> {
  const connected = () => [...set.relays].some((r) => r.status >= NDKRelayStatus.CONNECTED);
  if (connected()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (connected()) {
        clearInterval(timer);
        resolve(true);
      } else if (Date.now() - started > CONNECT_WAIT_MS) {
        clearInterval(timer);
        resolve(false);
      }
    }, 120);
  });
}

/** 同じ id でも、署名の違う写しは別のものとして渡す */
function forwarder(next: (event: RawEvent) => void) {
  const seen = new Set<string>();
  return (event: NDKEvent | NostrEvent) => {
    const raw = rawOf(event);
    const key = `${raw.id}:${raw.sig ?? ""}`;
    if (seen.has(key)) return;
    if (seen.size > 5000) seen.clear();
    seen.add(key);
    next(raw);
  };
}

const SUB_OPTS = {
  groupable: false,
  // 署名は marmot-ts が確かめる。確かめていないものを、端末のキャッシュに入れない
  skipVerification: true,
  dontSaveToCache: true,
  cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
} as const;

/** グループのイベント（kind 445）の、リレーの上のグループの番号（h タグ） */
const groupTagOf = (event: RawEvent): string | null => {
  const h = event.tags.find((t) => t[0] === "h")?.[1];
  return h && /^[0-9a-f]{64}$/.test(h) ? h : null;
};

/** 問い合わせが、1 つのグループのイベントだけを読むものなら、そのグループの番号 */
function groupOfFilters(filters: NDKFilter[]): string | null {
  if (filters.length !== 1 || !(filters[0].kinds as number[] | undefined)?.includes(GROUP_EVENT)) return null;
  const hs = (filters[0] as Record<string, unknown>)["#h"];
  return Array.isArray(hs) && hs.length === 1 && typeof hs[0] === "string" && /^[0-9a-f]{64}$/.test(hs[0]) ? hs[0] : null;
}

export function marmotNetwork(gate: Gate): NostrNetworkInterface {
  return {
    async publish(relays, event) {
      const targets = usable(relays);
      const out: Record<string, PublishResponse> = {};
      for (const given of relays) if (![...targets.values()].includes(given)) out[given] = { from: given, ok: false, message: t("このリレーにはつなげません") };
      if (targets.size === 0) return noted(event.kind, out);
      const urls = [...targets.keys()];
      const signed = new NDKEvent(ndk, event as NostrEvent);
      const mark = (url: string, r: Omit<PublishResponse, "from">) => {
        const given = targets.get(url) ?? url;
        out[given] = { from: given, ...r };
      };
      if (event.kind === GIFT_WRAP) {
        // 招待：DM と同じ道で（相手の DM 用リレーは、送るのにも認証が要ることが多い）
        try {
          for (const url of await publishWrapToInbox(signed, urls)) mark(norm(url), { ok: true });
        } catch (e) {
          for (const url of urls) mark(url, { ok: false, message: e instanceof Error ? e.message : String(e) });
        }
        return noted(event.kind, out);
      }
      for (const url of urls) holdRelay(url, "marmot-send");
      const release = () => {
        for (const url of urls) releaseRelay(url, "marmot-send");
      };
      try {
        const { first, settled } = await publishFast(signed, { relaySet: NDKRelaySet.fromRelayUrls(urls, ndk, false), timeoutMs: PUBLISH_TIMEOUT_MS });
        mark(norm(first), { ok: true });
        // 残りのリレーには裏で送り続ける（送り終わってから手放す）
        void settled.finally(release);
      } catch (e) {
        release();
        if (!(e instanceof PublishError)) throw e;
        for (const url of urls) {
          const reason = e.reasons.get(url) ?? e.message;
          // 返事がなかった・途中で切れたときは、届いたかもしれない（marmot-ts は同じものを送り直す）
          mark(url, { ok: false, message: reason, uncertain: /timeout|disconnect/i.test(reason) });
        }
      }
      return noted(event.kind, out);
    },

    async request(relays, filters) {
      const urls = [...usable(relays).keys()];
      if (urls.length === 0) throw new Error(t("つなげるリレーがありません"));
      for (const url of urls) holdRelay(url, "marmot-read");
      const release = () => {
        for (const url of urls) releaseRelay(url, "marmot-read");
      };
      const h = groupOfFilters(filtersOf(filters));
      try {
        const set = relaySetNow(urls);
        if (!(await waitConnected(set))) throw new Error(t("リレーにつながりませんでした"));
        const found = await new Promise<RawEvent[]>((resolve, reject) => {
          const got = new Map<string, RawEvent>();
          let done = false;
          const finish = (fn: () => void) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            sub.stop();
            fn();
          };
          const take = forwarder((raw) => {
            if (got.size < MAX_REQUEST_EVENTS) got.set(`${raw.id}:${raw.sig ?? ""}`, raw);
          });
          const sub = ndk.subscribe(filtersOf(filters), {
            ...SUB_OPTS,
            closeOnEose: true,
            relaySet: set,
            onEvent: take,
            onEventDup: (raw) => take(raw as NDKEvent | NostrEvent),
            onEose: () => finish(() => resolve([...got.values()])),
          });
          const timer = setTimeout(() => finish(() => reject(new Error(t("リレーが返事をしませんでした")))), REQUEST_WAIT_MS);
        });
        if (h) {
          // たまっていた分は、送る・変える仕事が終わってからライブラリに渡し、処理し終えるまで次の仕事を待たせる
          await gate.quiet(h);
          gate.batch(
            h,
            found.map((e) => e.id),
          );
        }
        return found;
      } finally {
        release();
      }
    },

    subscription(relays, filters) {
      return {
        subscribe(observer) {
          const urls = [...usable(relays).keys()];
          if (urls.length === 0) return { unsubscribe() {} };
          for (const url of urls) holdRelay(url, "marmot-sub");
          // グループのイベントは関所を通す（送る・変える仕事と、届いたものの処理を重ねない。gate.ts）
          const pass = forwarder((raw) => {
            const h = raw.kind === GROUP_EVENT ? groupTagOf(raw) : null;
            if (h) gate.incoming(h, raw.id, () => observer.next?.(raw));
            else observer.next?.(raw);
          });
          const sub = ndk.subscribe(filtersOf(filters), {
            ...SUB_OPTS,
            closeOnEose: false,
            relaySet: relaySetNow(urls),
            onEvent: pass,
            onEventDup: (raw) => pass(raw as NDKEvent | NostrEvent),
          });
          live.add(sub);
          let stopped = false;
          return {
            unsubscribe() {
              if (stopped) return;
              stopped = true;
              live.delete(sub);
              sub.stop();
              for (const url of urls) releaseRelay(url, "marmot-sub");
            },
          };
        },
      };
    },

    // 招待を送る先：相手の DM 用リレー（kind 10050。公開していない人は読み込みリレー）。
    // 調べられなかったとき（例外）は、marmot-ts がグループのリレーへ送る
    getUserInboxRelays: (pubkey) => inboxRelayUrls(pubkey),
  };
}
