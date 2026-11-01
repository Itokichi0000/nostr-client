import type NDK from "@nostr-dev-kit/ndk";
import type { NDKEvent, NDKFilter, NDKSubscription } from "@nostr-dev-kit/ndk";
import { foundEvents, NDKCacheAdapterSqlite, type NDKSqliteEventRecord } from "@nostr-dev-kit/mobile";

/**
 * 端末のキャッシュから 1 つの条件で読む行の上限。NDK Mobile の query は SQL に LIMIT がなく、
 * 条件に #e・#p などのタグがあると kind も時刻も見ずにそのタグの行を全部読み、全部を JSON にしてから絞っていた。
 * これが JS のスレッドで同期に走るので、iPhone で投稿を開く・通知を読み込む・書き直しを探すたびに止まっていた
 * （Web 版にはキャッシュがないので、Web の確認では一度も出ていなかった）。キャッシュは先に見せるためのもので、
 * 残りはリレーから届くので、読む数を絞っても困らない
 */
const ROW_CAP = 250;
/** 置き換え型（プロフィールなど）を人数分読むときの上限 */
const AUTHORS_CAP = 800;

type Param = string | number;

/** NDK の filterForCache と同じ（cacheUnconstrainFilter の条件を外して読む） */
function cacheFilters(subscription: NDKSubscription): NDKFilter[] {
  const drop = (subscription as unknown as { cacheUnconstrainFilter?: string[] }).cacheUnconstrainFilter;
  if (!drop) return subscription.filters;
  return subscription.filters
    .map((f) => {
      const copy = { ...f } as Record<string, unknown>;
      for (const key of drop) delete copy[key];
      return copy as NDKFilter;
    })
    .filter((f) => Object.keys(f).length > 0);
}

const list = (values: readonly unknown[]) => values.map(() => "?").join(",");

/** 条件を SQL にできるだけ写して（タグ・id・書いた人・kind・時刻）、上限を付けて読む */
function boundedQuery(cache: NDKCacheAdapterSqlite) {
  return (subscription: NDKSubscription): NDKEvent[] => {
    const results = new Map<string, NDKEvent>();
    for (const filter of cacheFilters(subscription)) {
      const where: string[] = [];
      const params: Param[] = [];
      let from = "events";
      const record = filter as Record<string, unknown>;
      const tagKey = Object.keys(record).find((k) => k.length === 2 && k[0] === "#" && Array.isArray(record[k]) && (record[k] as unknown[]).length > 0);
      if (tagKey) {
        const values = (record[tagKey] as unknown[]).filter((v): v is string => typeof v === "string");
        if (values.length === 0) continue;
        from = "events INNER JOIN event_tags ON events.id = event_tags.event_id";
        where.push(`event_tags.tag = ? AND event_tags.value IN (${list(values)})`);
        params.push(tagKey[1], ...values);
      }
      if (filter.ids?.length) {
        where.push(`events.id IN (${list(filter.ids)})`);
        params.push(...filter.ids);
      }
      if (filter.authors?.length) {
        where.push(`events.pubkey IN (${list(filter.authors)})`);
        params.push(...filter.authors);
      }
      if (filter.kinds?.length) {
        where.push(`events.kind IN (${list(filter.kinds)})`);
        params.push(...filter.kinds);
      }
      // 時刻だけ・条件なしは読まない（NDK も読まなかった）
      if (where.length === 0) continue;
      if (typeof filter.since === "number") {
        where.push("events.created_at >= ?");
        params.push(filter.since);
      }
      if (typeof filter.until === "number") {
        where.push("events.created_at <= ?");
        params.push(filter.until);
      }
      // 返す数（limit）より少し多めに読む（SQL にできない条件で落ちる行の分）
      let cap = filter.limit ? Math.min(filter.limit + 40, ROW_CAP) : ROW_CAP;
      if (filter.ids?.length) cap = Math.max(cap, filter.ids.length * 2);
      if (!filter.limit && filter.authors?.length && !tagKey) cap = Math.min(Math.max(cap, filter.authors.length * 2), AUTHORS_CAP);
      let rows: NDKSqliteEventRecord[] = [];
      try {
        rows = cache.db.getAllSync<NDKSqliteEventRecord>(
          `SELECT events.* FROM ${from} WHERE ${where.join(" AND ")} ORDER BY events.created_at DESC LIMIT ${cap}`,
          params,
        );
      } catch {
        rows = [];
      }
      if (rows.length > 0) for (const e of foundEvents(subscription, rows, filter)) results.set(e.id, e);
    }
    return [...results.values()];
  };
}

/** NDK Mobile の SQLite キャッシュ。起動直後から前回のタイムラインやプロフィールを表示できる */
export function createCacheAdapter(ndk: NDK) {
  const cache = new NDKCacheAdapterSqlite("sats-os-nostr", ndk);
  cache.initialize();
  cache.query = boundedQuery(cache);
  // タグで読むための索引。NDK Mobile の移行で event_tags を作り直したときに (tag, value) の索引が消え、
  // タグで読むたびに表を全部なめていた。作るのは裏で（大きなキャッシュでは少しかかる）
  void cache.db.execAsync("CREATE INDEX IF NOT EXISTS noroshi_event_tags_tag_value ON event_tags (tag, value);").catch(() => {});
  return cache;
}
