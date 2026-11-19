// リレーの接続を「いまつないでいる理由」ごとに数える（アプリのリレー・フィード・DM 用リレー）。
// どこかが使わなくなっても、ほかで使っているあいだは切らない。どこも使わなくなったときだけ切る
import {
  NDKRelaySet,
  normalizeRelayUrl,
  type NDKFilter,
  type NDKRelay,
  type NDKSubscription,
  type NDKSubscriptionOptions,
} from "@nostr-dev-kit/ndk";

import { DEV_RELAY_URL, JAPANESE_RELAYS, METADATA_RELAYS, SEARCH_RELAYS } from "@/config/relays";
import { usePrefs } from "@/lib/prefs";
import { ndk } from "./ndk";

/**
 * リレー → 理由 → その理由でつないでいる数。同じ理由でも、つないだところがそれぞれ手放すまで切らない
 * （部屋の画面を重ねて開いたとき・同時に送っている DM のように、同じ理由で何か所からもつなぐことがある。
 * 前は理由を 1 つずつしか覚えず、先に手放したところが、まだ使っているほかの画面のリレーまで切っていた）
 */
const reasons = new Map<string, Map<string, number>>();
/** holdRelay より前からつながっていた印 */
const PREEXISTING = "preexisting";
/** アプリのリレー（設定のリレー＋自分のリレー一覧）としてつないでいる理由（userRelays.ts の applyRelays） */
const APP_REASON = "app";
/** NDK が一時的につないでいたのを借りたリレー（holdRelay が「30 秒で外す」予約を取り消したもの。手放すときに NDK に返す） */
const borrowed = new Set<string>();
/** 偽の署名を送ってきたリレー。このセッションのあいだはつながない */
const quarantined = new Set<string>();

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};

/**
 * 聞き手（NDK の pool.on・ほかのファイルが登録した知らせ）を呼ぶ・包む。ここで投げると、NDK の emit（WebSocket の受け口）や
 * 呼んだ側まで例外が出て、iPhone の Release ではアプリごと落ちる。1 つの聞き手が投げても、ほかの聞き手は呼ぶ
 */
export function callSafely<A extends unknown[]>(fn: (...args: A) => void, ...args: A) {
  try {
    fn(...args);
  } catch (e) {
    if (__DEV__) console.warn("リレーの知らせの聞き手が失敗しました", e);
  }
}
const safely =
  <A extends unknown[]>(fn: (...args: A) => void) =>
  (...args: A) =>
    callSafely(fn, ...args);

/** NDK が一時的につないだリレーを 30 秒で外すための予約（NDK の中の値。公開されていない） */
function temporaryTimers(): Map<string, ReturnType<typeof setTimeout>> | undefined {
  return (ndk.pool as unknown as { temporaryRelayTimers?: Map<string, ReturnType<typeof setTimeout>> }).temporaryRelayTimers;
}

/**
 * NDK の「30 秒で外す」予約を取り消して、このアプリの持ち物にする。
 * 取り消さないと、DM 用リレーなど使い続けるつもりのリレーが 30 秒で外され、そこでの購読も消えていた。
 * NDK は外したあとも予約の記録を残すので（つなぎ直しても「一時的なもの」扱いのまま）、それも消す
 */
function adoptTemporary(u: string): boolean {
  const timers = temporaryTimers();
  const timer = timers?.get(u);
  if (timer === undefined) return false;
  clearTimeout(timer);
  timers!.delete(u);
  return true;
}

/**
 * reason のためにリレーをつないでおく（まだつないでいなければつなぐ）。
 * explicit: false なら、NDK の「使うと決めたリレー」（explicitRelayUrls）には入れない（つないでおくだけ）。
 * 入れると、書き手のない続く購読（NDK が送り先を決めるもの）が、そのリレーにも広がる（送り残しの再送のように、
 * 読むためではなくつないでおくだけのもの）
 */
export function holdRelay(url: string, reason: string, { explicit = true }: { explicit?: boolean } = {}) {
  const u = norm(url);
  if (quarantined.has(u)) return;
  const wasTemporary = adoptTemporary(u);
  let held = reasons.get(u);
  if (!held) {
    held = new Map<string, number>();
    // NDK が使っていたリレー（フォローの人の書き込みリレーなど）を借りた。手放すときは外さずに NDK に返す（forget）
    if (wasTemporary) borrowed.add(u);
    // 理由を数える前から NDK がつないでいたリレー（アプリのリレーなど）は、ここで手放しても切らない。
    // NDK が一時的につないでいただけのもの（アウトボックス）は、予約を取り消したのでこちらの持ち物にする
    if (ndk.pool.relays.has(u) && !wasTemporary) held.set(PREEXISTING, 1);
    reasons.set(u, held);
  }
  const n = held.get(reason) ?? 0;
  const added = n === 0;
  held.set(reason, n + 1);
  ensureInPool(u, explicit);
  if (added) roleChanged(reason, u, true);
}

function ensureInPool(u: string, explicit: boolean) {
  if (ndk.pool.relays.has(u)) return;
  if (explicit) {
    ndk.addExplicitRelay(u, undefined, true);
    // NDK は足すたびに一覧へ追記するので、同じものを重ねない
    dedupeExplicit(u);
  } else {
    // プールにだけ足してつなぐ（一時的なものではないので、NDK は 30 秒で外さない。手放したら forget で外す）
    ndk.pool.getRelay(u, true, false);
  }
}

function dedupeExplicit(u: string) {
  const list = ndk.explicitRelayUrls;
  if (!list) return;
  let seen = false;
  for (let i = 0; i < list.length; i++) {
    if (norm(list[i]) !== u) continue;
    if (seen) list.splice(i--, 1);
    seen = true;
  }
}

/**
 * 同じ理由ですでにつないでいれば何もしない（状態として持つもの：アプリのリレー・DM 用リレー）。
 * 手放すのは 1 回の releaseRelay。何度も呼ばれるところで holdRelay を使うと、数が増えたまま手放せなくなる
 */
export function holdRelayOnce(url: string, reason: string, opts?: { explicit?: boolean }) {
  const u = norm(url);
  if (!reasons.get(u)?.has(reason)) return holdRelay(url, reason, opts);
  // つないでいる理由はそのまま。プールから外れていたら戻す（前の holdRelay と同じ）
  if (!quarantined.has(u)) ensureInPool(u, opts?.explicit ?? true);
}

/** reason で 1 つ手放す。同じ理由でまだつないでいるところがあれば切らない。どの理由も残らなければ切る */
export function releaseRelay(url: string, reason: string) {
  const u = norm(url);
  const held = reasons.get(u);
  const n = held?.get(reason);
  if (!held || !n) return;
  if (n > 1) {
    held.set(reason, n - 1);
    return;
  }
  held.delete(reason);
  roleChanged(reason, u, false);
  if (held.size === 1 && held.has(PREEXISTING)) {
    reasons.delete(u);
    // アプリのリレーから外した（設定で消した・「自分のリレー一覧も使う」をオフにした）ときは、すぐ切る。
    // 前は、はじめからつないでいたリレーは外してもアプリを開き直すまでつながったままで、タイムラインの購読も送り続けていた。
    // ほかの理由（DM など）を手放しただけのときは、今までどおり切らない
    if (reason === APP_REASON) forget(u);
    return;
  }
  if (held.size > 0) return;
  reasons.delete(u);
  forget(u);
}

/**
 * プールから外し、NDK の「使うと決めたリレー」の一覧（explicitRelayUrls）からも消す。
 * 一覧に残すと、外したリレーがあとで一時的に使われたときに NDK が外さなくなり、見張り番もつなぎ直し続けて、
 * DM を送った先・検索リレーなどがつながったまま増えていった（使うほど重くなる原因の 1 つ）
 */
function forget(u: string) {
  const list = ndk.explicitRelayUrls;
  if (list) for (let i = list.length - 1; i >= 0; i--) if (norm(list[i]) === u) list.splice(i, 1);
  // NDK が使っていたリレーを借りていたときは、外さずに NDK に返す。外すと、そのリレーで続いていた購読
  // （ホームの、フォローの人の書き込みリレーへの購読）まで切れ、次に作り直すまでその人たちの投稿が届かなくなっていた
  // （DM の会話を開く・足あとを送るだけで起きる：相手の DM 用リレーは、その人の書き込みリレーと同じことが多い）
  const wasBorrowed = borrowed.delete(u);
  if (wasBorrowed && handBack(u)) return;
  ndk.pool.removeRelay(u);
  adoptTemporary(u);
}

/**
 * 借りていたリレーを NDK に返す：「使われなくなったら外す」予約を付け直す（続く購読が使っているあいだは外さない。
 * ndk.ts の keepLiveTemporaryRelays）。NDK は予約のあるリレーにだけ予約を付け直すので、空の予約を置いてから頼む
 */
function handBack(u: string): boolean {
  const relay = ndk.pool.relays.get(u);
  const timers = temporaryTimers();
  const pool = ndk.pool as unknown as { useTemporaryRelay?: (relay: NDKRelay, removeIfUnusedAfter?: number) => void };
  if (!relay || !timers || typeof pool.useTemporaryRelay !== "function") return false;
  timers.set(u, setTimeout(() => {}, 0));
  pool.useTemporaryRelay(relay);
  return timers.has(u);
}

/** どこかの用途でつないでおくと決めたリレーか（切れたらつなぎ直す対象） */
export function isHeld(url: string): boolean {
  const held = reasons.get(norm(url));
  if (!held) return false;
  for (const r of held.keys()) if (r !== PREEXISTING) return true;
  return false;
}

/** リレーを切ったときに知らせる先（画面のお知らせなど） */
const quarantineListeners = new Set<(url: string) => void>();
export function onRelayQuarantined(fn: (url: string) => void): () => void {
  quarantineListeners.add(fn);
  return () => quarantineListeners.delete(fn);
}

/** 偽の署名を送ってきたリレーを切り、このセッションのあいだはつなぎ直さない */
export function quarantineRelay(url: string) {
  const u = norm(url);
  if (quarantined.has(u)) return;
  quarantined.add(u);
  reasons.delete(u);
  forget(u);
  for (const fn of [...quarantineListeners]) callSafely(fn, u);
}

export function isQuarantined(url: string): boolean {
  return quarantined.has(norm(url));
}

// ─── 用途ごとのリレーの組（Amethyst の RelayBasedFilter と同じ考え方） ───────────────
// 書き手（authors）のない問い合わせは、NDK が「使うと決めたリレー」（explicitRelayUrls）全部に送る。
// そこには DM 用リレー・NIP-29 の部屋・nsite・検索・フィードのリレーも入っているので、反応の数・通知・キーワード通知が、
// 関係のない DM 用リレー（auth.nostr1.com など）にまで REQ を送り、認証を求められたり断られたりしていた。
// 用途ごとに送り先を決めて、NDK に渡す（relaySet）

/**
 * - general：ふだん読むリレー（アプリのリレー＋自分のリレー一覧 NIP-65）。反応の数・通知・キーワード通知
 * - index：人のプロフィール・リレー一覧を探すリレー（索引リレー＋ general）
 * - search：全文検索（NIP-50）のリレー
 * - dm：自分の DM 用リレー（kind 10050）
 * - local：ふだん読むリレーのうち、日本語圏のリレー（キーワード通知。だれの投稿でも流してもらうので、世界中の投稿が
 *   流れる大きなリレー（nos.lol・relay.damus.io など）には送らない）。1 つもなければ general
 */
export type RelayRole = "general" | "index" | "search" | "dm" | "local";

/** 用途に使うと決めた理由（holdRelay の reason）。general・local は「app」 */
const ROLE_REASON: Partial<Record<RelayRole, string>> = { general: "app", dm: "dm", local: "app" };

function heldFor(reason: string): string[] {
  const out: string[] = [];
  for (const [u, held] of reasons) if (held.has(reason) && !quarantined.has(u) && !isDeadRelay(u)) out.push(u);
  return out;
}

/** 用途ごとのリレー（URL）。ふだんのリレーがまだ決まっていない起動直後は、設定のリレー（開発モードは開発リレー） */
export function relaysFor(role: RelayRole): string[] {
  const dev = usePrefs.getState().relayMode === "dev";
  const general = () => {
    const held = heldFor("app");
    if (held.length > 0) return held;
    return (dev ? [DEV_RELAY_URL] : usePrefs.getState().relays).map(norm).filter((u) => !quarantined.has(u));
  };
  switch (role) {
    case "general":
      return general();
    case "index":
      return dev ? general() : [...new Set([...METADATA_RELAYS.map(norm), ...general()])].filter((u) => !isDeadRelay(u));
    case "search":
      return dev ? general() : SEARCH_RELAYS.map(norm);
    case "dm":
      return heldFor("dm");
    case "local": {
      const all = general();
      if (dev) return all;
      const jp = new Set(JAPANESE_RELAYS.map(norm));
      const local = all.filter((u) => jp.has(u));
      return local.length > 0 ? local : all;
    }
  }
}

/**
 * 用途ごとのリレーの組（NDK の購読・送信に渡す）。1 つもなければ undefined（NDK に任せる）。
 * ここではつながない（NDK の relay.connect は、つながないと決めたリレー・つなぎ直しの間を気にせずつなぐ）。
 * 購読はつながるのを待つので、つなぐのは見張り番（relayHealth.ts）と NDK のつなぎ直しに任せる
 */
export function readRelaySet(role: RelayRole, exclude?: (url: string) => boolean): NDKRelaySet | undefined {
  const urls = exclude ? relaysFor(role).filter((u) => !exclude(u)) : relaysFor(role);
  return urls.length > 0 ? NDKRelaySet.fromRelayUrls(urls, ndk, false) : undefined;
}

/** 用途のリレーが増えた・減ったときに知らせる先 */
const roleListeners = new Set<(reason: string, url: string, added: boolean) => void>();
function roleChanged(reason: string, url: string, added: boolean) {
  if (roleListeners.size === 0) return;
  for (const fn of [...roleListeners]) callSafely(fn, reason, url, added);
}

/**
 * 用途のリレーにだけ購読する。続く購読（closeOnEose でないもの）は、あとからその用途にリレーが足されたら
 * （自分のリレー一覧が届いたなど）、そのリレーにも送る（NDK の pool monitor の代わり。relaySet を渡した購読には、
 * NDK は「使うと決めたリレー」全部へ広げてしまうので、ndk.ts で止めている）
 */
export function subscribeRole(
  filters: NDKFilter | NDKFilter[],
  opts: NDKSubscriptionOptions,
  role: RelayRole,
  /** exclude：送らないリレー（ほかの購読がリレーごとに同じものを読んでいるときなど。あとから足されたリレーにも効く） */
  { exclude }: { exclude?: (url: string) => boolean } = {},
): NDKSubscription {
  const sub = ndk.subscribe(filters, { ...opts, relaySet: readRelaySet(role, exclude) });
  const reason = ROLE_REASON[role];
  if (opts.closeOnEose || !reason) return sub;
  const list = Array.isArray(filters) ? filters : [filters];
  const follow = (r: string, url: string, added: boolean) => {
    if (r !== reason || !added || isDeadRelay(url) || exclude?.(url) || !relaysFor(role).includes(url)) return;
    const relayFilters = (sub as unknown as { relayFilters?: Map<string, NDKFilter[]> }).relayFilters;
    if (!relayFilters || relayFilters.has(url)) return;
    const relay = ndk.pool.relays.get(url);
    if (!relay) return;
    relayFilters.set(url, list);
    relay.subscribe(sub, sub.filters);
  };
  roleListeners.add(follow);
  sub.on("close", () => roleListeners.delete(follow));
  return sub;
}

// ─── つながらないリレー ─────────────────────────────────────
// 何度もつながらないリレー（なくなった・断る・名前が引けない）は、しばらく人の投稿を読む先に選ばない（Amethyst の
// RelayOfflineTracker と同じ）。NDK は人ごとに書き込みリレーを 2 つ選ぶとき、つながるかどうかを見ないので、
// 1 つ目がなくなったリレーの人は、もう 1 つにしか聞かず、両方がなくなっていると投稿がまったく届かなかった

/** 短いあいだに続けて失敗したら、つながらないリレーとする */
const DEAD_AFTER_FAILS = 3;
const DEAD_WINDOW_MS = 10 * 60_000;
/** つながらないリレーとして扱う時間 */
const DEAD_FOR_MS = 10 * 60_000;
/** これより短くしかつながらなかったら、失敗に数える */
const STABLE_MS = 5000;

const upSince = new Map<string, number>();
const fails = new Map<string, { n: number; first: number }>();
const deadUntil = new Map<string, number>();
const deadListeners = new Set<(url: string, dead: boolean) => void>();

/** つながらないリレーになった・戻ったときに知らせる（ndk.ts が、人の書き込みリレーの選び直しに使う） */
export function onRelayDeadChange(fn: (url: string, dead: boolean) => void): () => void {
  deadListeners.add(fn);
  return () => deadListeners.delete(fn);
}

function setDead(u: string, dead: boolean) {
  if (dead) deadUntil.set(u, Date.now() + DEAD_FOR_MS);
  else if (!deadUntil.delete(u)) return;
  // 聞き手（ndk.ts の書き込みリレーの選び直しなど）が投げても、ほかの聞き手と、呼んだ NDK の知らせ（relay:disconnect など）に出さない
  for (const fn of [...deadListeners]) callSafely(fn, u, dead);
}

/** いま、つながらないリレーとして扱っているか */
export function isDeadRelay(url: string): boolean {
  // ふだんは 1 つもない。リレーを選ぶたびに何百回も呼ばれるので、URL をそろえる前に返す
  if (deadUntil.size === 0) return false;
  const u = norm(url);
  const until = deadUntil.get(u);
  if (until === undefined) return false;
  if (Date.now() < until) return true;
  setDead(u, false);
  return false;
}

/** 重さの記録・設定の画面：つながらないリレーとして扱っているもの */
export function deadRelays(): string[] {
  return [...deadUntil.keys()].filter((u) => isDeadRelay(u));
}

let tracking = false;

/** つながる・切れるを数え始める（アプリを起動したら 1 回。relayHealth.ts の startRelayWatchdog から） */
export function startDeadRelayTracking() {
  if (tracking) return;
  tracking = true;
  ndk.pool.on(
    "relay:ready",
    safely((relay: NDKRelay) => {
      const u = norm(relay.url);
      upSince.set(u, Date.now());
      setDead(u, false);
    }),
  );
  ndk.pool.on(
    "relay:disconnect",
    safely((relay: NDKRelay) => {
      const u = norm(relay.url);
      // 外したリレー（手放した・一時的なものを外した）は数えない
      if (!ndk.pool.relays.has(relay.url)) return;
      const since = upSince.get(u);
      upSince.delete(u);
      if (since !== undefined && Date.now() - since >= STABLE_MS) {
        fails.delete(u);
        return;
      }
      const f = fails.get(u);
      const now = Date.now();
      const next = f && now - f.first < DEAD_WINDOW_MS ? { n: f.n + 1, first: f.first } : { n: 1, first: now };
      fails.set(u, next);
      if (next.n >= DEAD_AFTER_FAILS) setDead(u, true);
      if (fails.size > 500) fails.delete(fails.keys().next().value as string);
    }),
  );
  ndk.pool.on("flapping", safely((relay: NDKRelay) => setDead(norm(relay.url), true)));
}
