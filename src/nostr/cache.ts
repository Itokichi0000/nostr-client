import type NDK from "@nostr-dev-kit/ndk";
import type { NDKEvent, NDKFilter, NDKRelay, NDKSubscription } from "@nostr-dev-kit/ndk";
import { foundEvents, NDKCacheAdapterSqlite, type NDKSqliteEventRecord } from "@nostr-dev-kit/mobile";

import { isForged, verifyInSlices } from "./sigQueue";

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

// ─── 端末のキャッシュには本物だけを書く ───────────────────────────
//
// NDK は届いたイベントを、署名の確かめ（後回し。sigQueue.ts）を始めてすぐ、確かめ終わる前にキャッシュへ書く。
// NDK Mobile は置き換え型（kind 0・3・10000 番台など）を「kind:pubkey:d」の 1 行に上書きし（前の行を先に消す）、
// kind 0 は profiles 表にも写して、書いた時刻を覚える（それより古いものは書かない）。そのため偽の新しいプロフィールが
// 1 つ届くだけで、本物の行が消えて偽物が残り、あとから届く本物は「もっと新しいものがある」として書かれなかった。
// 起動のたびに profiles 表を確かめずに全部プロフィールの置き場へ入れる（@nostr-dev-kit/react の useNDKInit）ので、
// 偽の名前・アイコン・Lightning アドレスを、消えるまで（30 日）出していた

type Row = Record<string, unknown>;
type CacheDb = {
  getAllSync: <T = Row>(sql: string, params?: Param[]) => T[];
  getFirstSync: <T = Row>(sql: string, params?: Param[]) => T | null;
  runSync: (sql: string, params?: Param[]) => unknown;
  execSync: (sql: string) => void;
};
/** NDK Mobile の中（型では private のもの）。npm run check:native が、NDK Mobile の形が変わっていないかを見る */
type Internals = {
  db: CacheDb;
  knownEventTimestamps: Map<string, number>;
  bufferWrite: (query: string, params: Param[]) => void;
  setEvent: (event: NDKEvent, filters: NDKFilter[], relay?: NDKRelay) => Promise<void>;
  getAllProfilesSync: () => Map<string, Row>;
  fetchProfileSync: (pubkey: string) => Row | null;
  query: (subscription: NDKSubscription) => NDKEvent[];
};

/** 確かめた本物の kind 0 の時刻（人ごとに、いちばん新しいもの）。profiles 表の行がこれと同じ時刻のときだけ信じる */
const CHECKED = "noroshi_profile_checked";

/**
 * NDK が届いたイベントの署名を確かめている途中の答え（そのイベントのもの。ndk.ts の signatureVerificationFunction が置く）。
 * NDK は確かめを始めた直後にキャッシュへ書きに来るので、書く前にこの答えを待つ（同じ計算をもう一度しない）
 */
const verdicts = new WeakMap<NDKEvent, Promise<boolean>>();
export function noteVerdict(event: NDKEvent, verdict: Promise<boolean>) {
  verdicts.set(event, verdict);
}

/**
 * 書く前に確かめる。NDK が始めた確かめの答えを待つだけで、もう一度は確かめない（NDK を通らずに書くもの：
 * 自分が送ったもの・verifyShown.ts が確かめたものは、sigQueue.ts が覚えている答えを使う）。
 * NDK の signatureVerified は見ない（NDK は確かめた結果を id だけで覚え、同じ id の別の署名にも同じ答えを付ける）
 */
function gateWrites(cache: Internals) {
  if (typeof cache.setEvent !== "function") return;
  const original = cache.setEvent.bind(cache);
  cache.setEvent = (event, filters, relay) => {
    if (!event.id || !event.sig || isForged(event.id, event.sig)) return Promise.resolve();
    return (verdicts.get(event) ?? verifyInSlices(event)).then(
      (ok) => {
        if (!ok) return;
        if (event.kind === 0) markChecked(cache, event);
        return original(event, filters, relay);
      },
      () => {},
    );
  };
}

function markChecked(cache: Internals, event: NDKEvent) {
  try {
    cache.bufferWrite(
      `INSERT INTO ${CHECKED} (pubkey, created_at) VALUES (?, ?) ON CONFLICT(pubkey) DO UPDATE SET created_at = excluded.created_at WHERE excluded.created_at > ${CHECKED}.created_at;`,
      [event.pubkey, event.created_at ?? 0],
    );
  } catch {
    // 書けなくても、次に届いたときにまた書く
  }
}

const PROFILE_COLUMNS = "p.pubkey, p.name, p.about, p.picture, p.banner, p.nip05, p.lud16, p.lud06, p.display_name, p.website, p.catched_at, p.created_at";
/** 確かめた本物から写した行だけ（同じ人の、確かめたいちばん新しい kind 0 と同じ時刻の行） */
const TRUSTED_PROFILES = `SELECT ${PROFILE_COLUMNS} FROM profiles p INNER JOIN ${CHECKED} c ON c.pubkey = p.pubkey AND c.created_at = p.created_at`;

/** NDK Mobile の getAllProfilesSync・fetchProfileSync と同じ形 */
function profileFromRow(r: Row): Row {
  return {
    name: r.name,
    about: r.about,
    picture: r.picture,
    banner: r.banner,
    nip05: r.nip05,
    lud16: r.lud16,
    lud06: r.lud06,
    displayName: r.display_name,
    website: r.website,
    created_at: r.created_at,
  };
}

/**
 * profiles 表は、確かめた本物から写した行だけを読む（起動のときにプロフィールの置き場へ入れるもの・NDK の fetchProfile）。
 * 前の版で偽物から写した行は読まない（その人の名前は、ふだんどおりリレーから確かめて読み直す）
 */
function guardProfileReads(cache: Internals) {
  cache.getAllProfilesSync = () => {
    const out = new Map<string, Row>();
    try {
      for (const r of cache.db.getAllSync<Row>(TRUSTED_PROFILES)) {
        if (typeof r.pubkey === "string") out.set(r.pubkey, { ...profileFromRow(r), cachedAt: r.catched_at });
      }
    } catch {
      // 読めなければ、起動のときは置き場を空で始める
    }
    return out;
  };
  cache.fetchProfileSync = (pubkey) => {
    try {
      const r = cache.db.getFirstSync<Row>(`${TRUSTED_PROFILES} WHERE p.pubkey = ?`, [pubkey]);
      return r ? { ...profileFromRow(r), fetchedAt: r.catched_at } : null;
    } catch {
      return null;
    }
  };
}

/** 保存した行（NDK の serialize(true, true)：[0, pubkey, created_at, kind, tags, content, sig, id]）の id と署名 */
function storedIdSig(json: unknown): { id?: string; sig?: string } {
  try {
    const a = JSON.parse(String(json)) as unknown[];
    const [x, y] = [a[6], a[7]].map((v) => (typeof v === "string" ? v : ""));
    return x.length === 128 ? { sig: x, id: y } : { id: x, sig: y };
  } catch {
    return {};
  }
}

/**
 * 偽の署名のイベントを、端末のキャッシュから消す（ndk.ts の event:invalid-sig が呼ぶ）。置き換え型は「kind:pubkey:d」の行。
 * 消すのは、保存してある行がこの偽物（同じ id と署名）のときだけ（本物の署名だけ壊した写しで、本物の行を消させない）。
 * kind 0 は profiles 表の行も、この偽物から写したもの（同じ時刻）で、同じ時刻の本物を確かめていないときだけ消す
 */
function forgetForged(cache: Internals, event: NDKEvent) {
  if (!event.id || !event.sig) return;
  try {
    const ref = event.isReplaceable() ? event.tagAddress() : event.id;
    const row = cache.db.getFirstSync<{ event: unknown }>("SELECT event FROM events WHERE id = ?;", [ref]);
    const stored = row ? storedIdSig(row.event) : null;
    if (stored && stored.id === event.id && stored.sig === event.sig) {
      // 書きためている NDK の書き込み（裏で 0.1 秒ごと）を待たずに消す。待つと、その間に届いた古い本物が「もっと新しいものがある」で捨てられる
      cache.db.runSync("DELETE FROM events WHERE id = ?;", [ref]);
      cache.db.runSync("DELETE FROM event_tags WHERE event_id IN (?, ?);", [ref, event.id]);
      if (cache.knownEventTimestamps.get(ref) === event.created_at) cache.knownEventTimestamps.delete(ref);
    }
    if (event.kind === 0 && typeof event.created_at === "number") {
      cache.db.runSync(
        `DELETE FROM profiles WHERE pubkey = ? AND created_at = ? AND NOT EXISTS (SELECT 1 FROM ${CHECKED} c WHERE c.pubkey = ? AND c.created_at = ?);`,
        [event.pubkey, event.created_at, event.pubkey, event.created_at],
      );
    }
  } catch {
    // 消せなくても、読むところで確かめている
  }
}

/**
 * 端末のキャッシュから読んだプロフィール（kind 0）も確かめる。偽物なら NDK が見つけたときと同じ扱い（ndk.ts。キャッシュから消す）、
 * 本物なら「確かめた」の印を付ける（次に起動したとき、その行を読む）。NDK はキャッシュから読んだものを確かめず、
 * リレーから同じものが届いても「重なり」として書き直さないので、ここで印を付けないと、前の版から持っている行はずっと読まれない。
 * プロフィールは名簿（directory.ts）などが使う前に確かめるので、同じ確かめを待つだけで、ほとんど増えない
 */
function recheckCachedProfiles(cache: Internals, ndk: NDK) {
  const query = cache.query;
  cache.query = (subscription) => {
    const found = query(subscription);
    for (const e of found) {
      if (e.kind !== 0 || !e.sig) continue;
      void verifyInSlices(e).then((ok) => {
        if (ok) markChecked(cache, e);
        else ndk.reportInvalidSignature(e);
      });
    }
    return found;
  };
}

/** 偽の署名のイベントを端末のキャッシュから消す（キャッシュのない Web 版では何もしない） */
export type ForgetForged = { forgetForged?: (event: NDKEvent) => void };

/** NDK Mobile の SQLite キャッシュ。起動直後から前回のタイムラインやプロフィールを表示できる */
/** NDK Mobile が起動のときに読む、保存してある全部のイベントの id と時刻 */
const WARM_SQL = "SELECT id, created_at FROM events";
/**
 * 代わりに読むもの：置き換え型だけ（kind 0・3、10000〜19999、30000〜39999。同じ座標の古い版で新しい版を上書きしないように、
 * 時刻を比べる要るもの）。ふつうの投稿・反応は、同じものを書き直さないだけなので、書くときに重なりを無視する（INSERT OR IGNORE）
 */
const WARM_REPLACEABLE_SQL =
  "SELECT id, created_at FROM events WHERE kind IN (0, 3) OR (kind BETWEEN 10000 AND 19999) OR (kind BETWEEN 30000 AND 39999)";

/**
 * 起動のときの読み込みを軽くする（2026-11-03、iPhone で開いてすぐ固まる）。NDK Mobile は端末のキャッシュを開くとき、
 * 保存してある全部のイベント（何万行）の id と時刻を、JS のスレッドで同期に読んで覚えていた（最初の画面が出る前）。
 * 置き換え型の分だけを読み、ほかは書くときに重なりを無視する
 */
function lightInitialize(cache: Internals & { initialize: () => void }) {
  const db = cache.db;
  if (typeof db?.getAllSync !== "function") return cache.initialize();
  const getAll = db.getAllSync;
  db.getAllSync = ((sql: string, ...rest: unknown[]) =>
    (getAll as (s: string, ...r: unknown[]) => unknown[]).call(db, sql === WARM_SQL ? WARM_REPLACEABLE_SQL : sql, ...rest)) as CacheDb["getAllSync"];
  try {
    cache.initialize();
  } finally {
    db.getAllSync = getAll;
  }
  if (typeof cache.bufferWrite !== "function") return;
  const bufferWrite = cache.bufferWrite.bind(cache);
  cache.bufferWrite = (query, params) =>
    bufferWrite(
      query.startsWith("INSERT INTO events ")
        ? `INSERT OR IGNORE INTO events ${query.slice("INSERT INTO events ".length)}`
        : query.startsWith("INSERT INTO event_tags ")
          ? `INSERT OR IGNORE INTO event_tags ${query.slice("INSERT INTO event_tags ".length)}`
          : query,
      params,
    );
}

export function createCacheAdapter(ndk: NDK) {
  const cache = new NDKCacheAdapterSqlite("sats-os-nostr", ndk);
  lightInitialize(cache as unknown as Internals & { initialize: () => void });
  cache.query = boundedQuery(cache);
  // タグで読むための索引。NDK Mobile の移行で event_tags を作り直したときに (tag, value) の索引が消え、
  // タグで読むたびに表を全部なめていた。作るのは裏で（大きなキャッシュでは少しかかる）
  void cache.db.execAsync("CREATE INDEX IF NOT EXISTS noroshi_event_tags_tag_value ON event_tags (tag, value);").catch(() => {});
  const inner = cache as unknown as Internals;
  try {
    // 起動のときにプロフィールを読む前に要るので、その場で作る（小さな表）
    inner.db.execSync(`CREATE TABLE IF NOT EXISTS ${CHECKED} (pubkey TEXT PRIMARY KEY, created_at INTEGER NOT NULL);`);
  } catch {
    // 作れなければ、信じるプロフィールの行がないものとして読む（リレーから読み直す）
  }
  gateWrites(inner);
  guardProfileReads(inner);
  recheckCachedProfiles(inner, ndk);
  (cache as ForgetForged).forgetForged = (event) => forgetForged(inner, event);
  return cache;
}
