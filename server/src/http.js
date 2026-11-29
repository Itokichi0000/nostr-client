// アプリから通知用トークンを登録する API
//   POST   /register  { token, pubkey, relays, types, marmotGroups? }   NIP-98（kind 27235）で pubkey の持ち主だと示す
//   DELETE /register  { token }   NIP-98 で、その端末を登録した公開鍵の持ち主だと示す
//   GET    /health
//
// 守っていること：
// - 登録できるのは、その公開鍵の秘密鍵を持っている人だけ（NIP-98 の署名。だれかの公開鍵で登録して通知を横取り・
//   その人の登録の枠を埋める、をさせない）。API_KEY（X-Api-Key）は追加の合言葉。アプリに入るので秘密にはならない
// - ブラウザからの登録は受けない（Origin のある要求・JSON でない要求は断る。開いたページから勝手に登録させない）
// - 見張るリレーは wss:// の公開ホスト（名前を引いて、家の中・このパソコンのアドレスなら断る）、ポートは 443 だけ
// - 同じ所からの要求は 1 分に 20 回まで。見張るリレーの数は全体で 50 個まで（1 つの公開鍵で 20 個まで）。
//   上限で足せないリレーがあるときは、黙って捨てずに 429 を返す（登録した人が気づけるように）
// - 登録を消す・ほかの公開鍵の端末に付け替えるのも、その端末を登録した公開鍵の署名がいる（トークンだけでは消せない）
// - ALLOWED_PUBKEYS を書くと、その公開鍵だけが登録できる（鍵はだれでも作れるので、書かないと知らない人が登録の枠を埋められる）。
//   外から届くアドレスで待ち受けるのに ALLOWED_PUBKEYS がないときは、OPEN_REGISTRATION=1 がなければ起動しない（index.js）
// - PUBLIC_URL がないときは、このパソコン・家の中から（つないできた相手のアドレスで見る。Host は見ない）の登録だけ
// - リバースプロキシの後ろでは TRUST_PROXY に、そのプロキシのアドレスを書く（1 はこのパソコンの中のプロキシ）。
//   そのプロキシからの要求だけ、X-Forwarded-For の右から、プロキシでない最初のアドレスで数える
// - 遅い送り手（slowloris）でつなぎっぱなしにさせないよう、ヘッダー・要求・つなぎっぱなしの時間に上限がある
import { createHash, timingSafeEqual } from "node:crypto";
import { promises as dns } from "node:dns";
import { createServer } from "node:http";
import { isIP } from "node:net";

import { NDKEvent } from "@nostr-dev-kit/ndk";

import { idMatchesContent } from "./eventId.js";
import { MAX_GROUP_RELAYS, MAX_GROUPS_PER_DEVICE } from "./store.js";

const HEX64 = /^[0-9a-f]{64}$/;
const EXPO_TOKEN = /^Expo(nent)?PushToken\[[^\]]{1,200}\]$/;
const MAX_BODY = 32 * 1024;
// 登録は全体で 200 台、1 つの公開鍵に 5 台まで（誰でも登録できる状態でも、ふくらまないように）
export const MAX_DEVICES = 200;
export const MAX_PER_PUBKEY = 5;
/** 1 台が足せる見張るリレーの数と、全体で見張る（端末から足された）リレーの数 */
const RELAYS_PER_DEVICE = 20;
export const MAX_EXTRA_RELAYS = 50;
/** 1 つの公開鍵（その人の端末を合わせて）が足せる見張るリレーの数（1 人で全体の枠を埋めさせない） */
export const MAX_RELAYS_PER_PUBKEY = 20;
const RELAY_MAX_LEN = 256;
const HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const IPV4 = /^\d+(\.\d+){3}$/;
/** NIP-98 の署名の時刻のずれの上限 */
const AUTH_WINDOW_SEC = 60;
/** 同じ所（IP）からの要求の上限 */
export const RATE_PER_MINUTE = 20;
/** 遅い送り手でつなぎっぱなしにさせない時間の上限（ミリ秒） */
export const TIMEOUTS = { headers: 10_000, request: 15_000, keepAlive: 5_000, socket: 20_000 };

/**
 * 見張るリレーとして受け付ける URL か（形だけ。名前の行き先は resolvesPublic で見る）。
 * wss:// で、ふつうのホスト名（IP・localhost・.local は不可）、ポートなし（443）だけ。
 * allowLocal のとき（テストと開発リレー）は ws://localhost も通す
 */
export function relayAllowed(url, allowLocal = false) {
  if (typeof url !== "string" || url.length === 0 || url.length > RELAY_MAX_LEN) return false;
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (allowLocal && u.protocol === "ws:" && host === "localhost") return true;
  if (u.protocol !== "wss:") return false;
  if (u.port && u.port !== "443") return false;
  if (!HOSTNAME.test(host) || IPV4.test(host)) return false;
  if (host === "localhost" || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) return false;
  return true;
}

/** 家の中・このパソコン・特別な用途のアドレスか */
export function isPrivateAddress(address) {
  const kind = isIP(address);
  if (kind === 4) return v4Private(address);
  if (kind === 6) return v6Private(address);
  return true;
}

function v4Private(address) {
  const [a, b, c] = address.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    // IETF の予約（192.0.0.0/24。NAT64 の番地などに使う）
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** IPv6 の番地を 16 ビットずつ 8 つに（読めなければ null）。末尾の IPv4 の書き方（::ffff:1.2.3.4）も読む */
function v6Words(ip) {
  let s = ip.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  let tail = [];
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const p = dotted[2].split(".").map(Number);
    if (p.some((n) => n > 255)) return null;
    tail = [(p[0] << 8) | p[1], (p[2] << 8) | p[3]];
    s = dotted[1].endsWith("::") ? dotted[1] : dotted[1].slice(0, -1);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (x) => (x === "" ? [] : x.split(":").map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN)));
  const head = part(halves[0]);
  const rest = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - rest.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const words = [...head, ...new Array(halves.length === 2 ? fill : 0).fill(0), ...rest, ...tail];
  return words.length === 8 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffff) ? words : null;
}

const v4Of = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/**
 * IPv6 の家の中・特別な番地。IPv4 を包んだ形（::ffff:・NAT64 の 64:ff9b::/96・6to4 の 2002::/16）は中の IPv4 で見る
 * （前は 16 進で書いた 64:ff9b::c0a8:101 や 2002:c0a8:101:: を公開の番地として通していた）
 */
function v6Private(ip) {
  const w = v6Words(ip);
  if (!w) return true;
  const zero = (from, to) => w.slice(from, to).every((x) => x === 0);
  if (zero(0, 5) && w[5] === 0xffff) return v4Private(v4Of(w[6], w[7]));
  if (zero(0, 6)) return true;
  if (w[0] === 0x64 && w[1] === 0xff9b) return zero(2, 6) ? v4Private(v4Of(w[6], w[7])) : true;
  if (w[0] === 0x2002) return v4Private(v4Of(w[1], w[2]));
  // Teredo（2001:0::/32。中の IPv4 は隠してある）・捨てる番地（100::/64）
  if (w[0] === 0x2001 && w[1] === 0) return true;
  if (w[0] === 0x100 && zero(1, 4)) return true;
  const first = w[0];
  return first === 0 || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0 || (first & 0xff00) === 0xff00;
}

/** ::ffff:1.2.3.4 を 1.2.3.4 にする（IPv6 で待ち受けているときの IPv4 の相手） */
const bareAddress = (a) => String(a ?? "").toLowerCase().replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, "$1");

/** このパソコンの中のアドレスか（127.x・::1） */
export function isLoopbackAddress(address) {
  const a = bareAddress(address);
  return a === "::1" || (isIP(a) === 4 && a.startsWith("127."));
}

/** 待ち受けるアドレスが、このパソコンの中だけか（localhost・127.x・::1） */
export function isLoopbackHost(host) {
  const h = String(host ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || isLoopbackAddress(h);
}

/**
 * 待ち受けるアドレス。HOST を書いていればそれ。書いていなければ、外から登録を受けるとき（PUBLIC_URL があるとき）だけ
 * すべてのアドレス（0.0.0.0）、それ以外はこのパソコンの中だけ（127.0.0.1）
 */
export function bindHost({ host, registration, publicUrl }) {
  if (host) return host;
  return registration && publicUrl ? "0.0.0.0" : "127.0.0.1";
}

/**
 * 起動してはいけない設定なら、その理由（なければ null）。外から届くアドレスで登録を受けるのに ALLOWED_PUBKEYS がないと、
 * 使い捨ての鍵で登録の枠（全体 200 台・リレー 50 個）を埋めて、ほかの人を登録できなくできる。
 * それでもだれでも登録できるようにするときは OPEN_REGISTRATION=1 を書く
 */
export function startupProblem({ host, registration, allowedPubkeys, openRegistration }) {
  if (!registration || isLoopbackHost(host) || allowedPubkeys.length > 0 || openRegistration) return null;
  return `${host} で待ち受けて、だれでも登録できる設定です。ALLOWED_PUBKEYS に登録できる公開鍵を書くか、だれでも登録できてよいなら OPEN_REGISTRATION=1 を書いてください`;
}

/** 名前を引いて、行き先がすべて公開のアドレスなら true（引けなければ false） */
async function resolvesPublic(url, lookup) {
  try {
    const host = new URL(url).hostname;
    const addrs = await lookup(host);
    return addrs.length > 0 && addrs.every((a) => !isPrivateAddress(a.address));
  } catch {
    return false;
  }
}

const defaultLookup = (host) => dns.lookup(host, { all: true, verbatim: true });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** 合言葉を、かかる時間で中身がわからないように比べる */
function sameSecret(given, expected) {
  if (typeof given !== "string") return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * NIP-98（HTTP の要求に付ける kind 27235 の署名）を確かめて、署名した公開鍵を返す。おかしければ null。
 * - u は urls のどれか（PUBLIC_URL、なければ このパソコン・家の中の IP の Host から作った URL）、method は要求と同じ
 * - payload は本文の sha256（本文を差し替えて使い回せない）
 * - 時刻は前後 60 秒、同じ署名は 1 回だけ
 */
export function verifyNip98(header, { method, urls, body, nowSec, seen }) {
  const m = /^Nostr ([A-Za-z0-9+/=_-]{1,8192})$/.exec(header ?? "");
  if (!m) return null;
  let raw;
  try {
    raw = JSON.parse(Buffer.from(m[1], "base64").toString("utf8"));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || raw.kind !== 27235 || !Array.isArray(raw.tags)) return null;
  if (typeof raw.pubkey !== "string" || !HEX64.test(raw.pubkey) || typeof raw.sig !== "string") return null;
  if (!Number.isInteger(raw.created_at) || Math.abs(raw.created_at - nowSec) > AUTH_WINDOW_SEC) return null;
  const tag = (name) => raw.tags.find((t) => Array.isArray(t) && t[0] === name)?.[1];
  if (!urls.includes(tag("u")) || String(tag("method") ?? "").toUpperCase() !== method) return null;
  if (tag("payload") !== createHash("sha256").update(body).digest("hex")) return null;
  // id を中身から計算し直してから署名を確かめる（NDK の確かめは id だけで済ませることがある）
  if (!idMatchesContent(raw)) return null;
  if (seen.has(raw.id)) return null;
  try {
    if (!new NDKEvent(undefined, raw).verifySignature(false)) return null;
  } catch {
    return null;
  }
  seen.set(raw.id, nowSec);
  for (const [id, at] of seen) if (at < nowSec - AUTH_WINDOW_SEC * 2) seen.delete(id);
  return raw.pubkey;
}

/** ALLOWED_PUBKEYS（カンマ区切りの 16 進数の公開鍵）を読む。形の違うものは捨てる */
export function parsePubkeys(value) {
  return (value ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter((v) => HEX64.test(v));
}

/**
 * PUBLIC_URL がないときに、Host から作ってよい /register の URL。このパソコン（localhost・127.0.0.1・::1）か、
 * 家の中の IP（192.168.x.x など）を直に書いた Host だけ。ふつうのホスト名は、送り手が書いた Host を信じることになるので作らない。
 * Host は送り手が書けるので、つないできた相手（remote。ソケットのアドレス、信じるプロキシの後ろならその先の相手）が
 * このパソコン・家の中のアドレスのときだけ（外から Host: 127.0.0.1 と書いて「家の中」のふりをさせない）。
 * localhost の Host は、相手がこのパソコンの中のときだけ
 */
export function localRegisterUrls(hostHeader, remote) {
  if (typeof hostHeader !== "string" || hostHeader.length === 0 || hostHeader.length > 300) return [];
  const from = bareAddress(remote);
  if (isIP(from) === 0 || !isPrivateAddress(from)) return [];
  let host;
  try {
    host = new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return [];
  }
  const bare = host.replace(/^\[|\]$/g, "");
  const local = host === "localhost" ? isLoopbackAddress(from) : isIP(bare) !== 0 && isPrivateAddress(bare);
  if (!local) return [];
  return [`https://${hostHeader}/register`, `http://${hostHeader}/register`];
}

/**
 * TRUST_PROXY を読む：信じるプロキシのアドレスか（なければ null）。
 * 1 は前の版と同じ書き方で、このパソコンの中のプロキシ（127.x・::1）だけ。ほかはカンマ区切りの IP アドレス
 * @returns {((address: string) => boolean) | null}
 */
export function parseTrustProxy(value) {
  if (value === true) return isLoopbackAddress;
  if (Array.isArray(value)) value = value.join(",");
  if (typeof value !== "string" || value.trim() === "" || value.trim() === "0") return null;
  if (value.trim() === "1") return isLoopbackAddress;
  const list = new Set(
    value
      .split(",")
      .map((v) => bareAddress(v.trim()))
      .filter((v) => isIP(v) !== 0),
  );
  if (list.size === 0) return null;
  return (address) => list.has(bareAddress(address));
}

/**
 * 回数を数える相手。信じるプロキシからの要求だけ、X-Forwarded-For を右から見て、信じるプロキシでない最初のアドレス
 * （左のほうは送り手が書ける）。信じるプロキシでない相手が X-Forwarded-For を書いてきても使わない
 * @param {((address: string) => boolean) | boolean | null | undefined} trustProxy
 */
export function clientAddress(req, trustProxy) {
  const trusted = typeof trustProxy === "function" ? trustProxy : trustProxy === true ? isLoopbackAddress : null;
  const remote = req.socket?.remoteAddress ?? "";
  const forwarded = req.headers["x-forwarded-for"];
  if (!trusted || !trusted(remote) || typeof forwarded !== "string") return remote;
  const hops = forwarded
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(-20);
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i];
    if (hop.length > 64 || isIP(bareAddress(hop)) === 0) return remote;
    if (!trusted(hop)) return hop;
  }
  return hops[0] ?? remote;
}

/**
 * @param {{
 *   store: import("./store.js").Store,
 *   apiKey?: string,
 *   onChange: () => void,
 *   allowLocalRelays?: boolean,
 *   registration?: boolean,
 *   publicUrl?: string,
 *   lookup?: (host: string) => Promise<{ address: string }[]>,
 *   now?: () => number,
 *   ratePerMinute?: number,
 *   allowedPubkeys?: string[],
 *   trustProxy?: boolean | string | string[] | ((address: string) => boolean) | null,
 *   log?: (...a: unknown[]) => void,
 * }} opts
 */
export function createApi({
  store,
  apiKey,
  onChange,
  allowLocalRelays = process.env.NODE_ENV === "test" || process.env.DEV_RELAY === "1",
  registration = true,
  publicUrl = process.env.PUBLIC_URL || undefined,
  lookup = defaultLookup,
  now = Date.now,
  ratePerMinute = RATE_PER_MINUTE,
  allowedPubkeys = parsePubkeys(process.env.ALLOWED_PUBKEYS),
  trustProxy = process.env.TRUST_PROXY,
  log = console.error,
}) {
  const trusted = typeof trustProxy === "function" ? trustProxy : parseTrustProxy(trustProxy);
  const allowed = allowedPubkeys.length > 0 ? new Set(allowedPubkeys) : null;
  const seenAuth = new Map();
  let warnedPublicUrl = false;
  function warnPublicUrl() {
    if (warnedPublicUrl) return;
    warnedPublicUrl = true;
    log("[notify] 外からの端末の登録を断りました。.env の PUBLIC_URL に、アプリの EXPO_PUBLIC_NOTIFY_SERVER_URL と同じ URL を書いてください");
  }
  /** IP → 要求の時刻 */
  const hits = new Map();

  function tooMany(ip) {
    const t = now();
    const list = (hits.get(ip) ?? []).filter((h) => h > t - 60_000);
    // 上限を超えたあとの要求は数に入れない（あふれさせ続けても並びが伸びず、上限が解けるのも遅くならない）
    const over = list.length >= ratePerMinute;
    if (!over) list.push(t);
    hits.set(ip, list);
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.length === 0 || v.at(-1) <= t - 60_000) hits.delete(k);
    return over;
  }

  /**
   * ほかの端末がすでに見張らせているリレーと合わせて、全体の上限と、その公開鍵の上限におさまる分だけ。
   * おさまらなかった数も返す（黙って捨てずに、断る）
   */
  function capRelays(token, relays, pubkey) {
    const others = new Set();
    const mine = new Set();
    for (const [t, r] of store.registrations) {
      if (t === token) continue;
      r.relays.forEach((u) => others.add(u));
      if (r.pubkey === pubkey) r.relays.forEach((u) => mine.add(u));
    }
    const out = [];
    let dropped = 0;
    for (const url of relays) {
      if (out.includes(url)) continue;
      const overAll = !others.has(url) && others.size + out.filter((u) => !others.has(u)).length >= MAX_EXTRA_RELAYS;
      const overMine = !mine.has(url) && mine.size + out.filter((u) => !mine.has(u)).length >= MAX_RELAYS_PER_PUBKEY;
      if (overAll || overMine) {
        dropped += 1;
        continue;
      }
      out.push(url);
    }
    return { accepted: out, dropped };
  }

  /** 署名を向ける /register の URL（PUBLIC_URL、なければ このパソコン・家の中から来たときだけ Host から作る） */
  function registerUrls(req) {
    return publicUrl ? [`${publicUrl.replace(/\/+$/, "")}/register`] : localRegisterUrls(req.headers.host, clientAddress(req, trusted));
  }

  async function handle(req, res, reply) {
    const url = new URL(req.url ?? "/", "http://localhost");

    if (req.method === "GET" && url.pathname === "/health") return reply(200, { ok: true });
    if (url.pathname !== "/register" || !registration) return reply(404, { error: "not found" });
    if (tooMany(clientAddress(req, trusted))) return reply(429, { error: "too many requests" });
    // ブラウザのページからの要求（Origin 付き）は受けない。アプリ（iPhone）からの要求には Origin がない
    if (req.headers.origin !== undefined) return reply(403, { error: "forbidden" });
    if (!/^application\/json(\s*;|$)/i.test(req.headers["content-type"] ?? "")) return reply(415, { error: "content-type must be application/json" });
    if (apiKey && !sameSecret(req.headers["x-api-key"], apiKey)) return reply(401, { error: "unauthorized" });

    let raw;
    try {
      raw = await readBody(req);
    } catch {
      return reply(400, { error: "invalid json" });
    }
    let body;
    try {
      body = JSON.parse(raw.toString("utf8") || "{}");
    } catch {
      return reply(400, { error: "invalid json" });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply(400, { error: "invalid json" });
    if (typeof body.token !== "string" || !EXPO_TOKEN.test(body.token)) return reply(400, { error: "invalid token" });

    if (req.method !== "DELETE" && req.method !== "POST") return reply(405, { error: "method not allowed" });
    // u は PUBLIC_URL（外から見える URL）に向けた署名だけ。PUBLIC_URL がないときは、このパソコン・家の中から来て、Host が
    // このパソコン・家の中の IP のときだけ Host から作る（Host は送り手が書けるので、ほかのサイト（evil.example）に向けて
    // 書かせた署名を Host: evil.example で通させない）
    const urls = registerUrls(req);
    if (urls.length === 0) {
      warnPublicUrl();
      return reply(401, { error: "nip-98 auth required (PUBLIC_URL is not set)" });
    }
    const signer = verifyNip98(req.headers.authorization, {
      method: req.method,
      urls,
      body: raw,
      nowSec: Math.floor(now() / 1000),
      seen: seenAuth,
    });
    const current = store.registrations.get(body.token);

    if (req.method === "DELETE") {
      // 消せるのは、その端末を登録した公開鍵の持ち主だけ（トークンを知っているだけでは消せない）
      if (!signer) return reply(401, { error: "nip-98 auth required" });
      if (current && current.pubkey !== signer) return reply(403, { error: "this token is registered to another pubkey" });
      if (current && store.remove(body.token)) onChange();
      return reply(200, { ok: true });
    }
    if (typeof body.pubkey !== "string" || !HEX64.test(body.pubkey)) return reply(400, { error: "invalid pubkey" });
    if (signer !== body.pubkey) return reply(401, { error: "nip-98 auth required" });
    if (allowed && !allowed.has(body.pubkey)) return reply(403, { error: "this pubkey is not allowed" });
    // ほかの公開鍵で登録した端末の付け替えは通す：1 台の端末でアカウントを切り替えたとき、前のアカウントの署名者はもう手元にない。
    // 付け替えには、新しい公開鍵の NIP-98 の署名と、端末のトークン（Expo とこのサーバーしか知らない）の両方が要る
    const isNew = !current;
    if (isNew && store.registrations.size >= MAX_DEVICES) return reply(429, { error: "too many devices" });
    const sameOwner = [...store.registrations.entries()].filter(([t, r]) => r.pubkey === body.pubkey && t !== body.token).length;
    if (sameOwner >= MAX_PER_PUBKEY) return reply(429, { error: "too many devices for this pubkey" });
    const shaped = Array.isArray(body.relays) ? body.relays.filter((r) => relayAllowed(r, allowLocalRelays)).slice(0, RELAYS_PER_DEVICE) : [];
    // グループチャット（Marmot）：グループの番号（h タグ）とリレー。リレーは見張るリレーと同じ上限・確かめを通す
    const rawGroups = Array.isArray(body.marmotGroups) ? body.marmotGroups.slice(0, MAX_GROUPS_PER_DEVICE) : [];
    const groupShapes = rawGroups
      .filter((g) => g && typeof g === "object" && typeof g.h === "string" && HEX64.test(g.h) && Array.isArray(g.relays))
      .map((g) => ({ h: g.h, relays: g.relays.filter((r) => relayAllowed(r, allowLocalRelays)).slice(0, MAX_GROUP_RELAYS) }));
    const wanted = [...new Set([...shaped, ...groupShapes.flatMap((g) => g.relays)])];
    const checked = await Promise.all(wanted.map(async (r) => (r.startsWith("ws://") || (await resolvesPublic(r, lookup)) ? r : null)));
    const { accepted, dropped } = capRelays(body.token, checked.filter(Boolean), body.pubkey);
    if (dropped > 0) return reply(429, { error: "too many relays", dropped });
    const relays = accepted.filter((r) => shaped.includes(r));
    const groups = groupShapes.map((g) => ({ h: g.h, relays: g.relays.filter((r) => accepted.includes(r)) })).filter((g) => g.relays.length > 0);
    const types = body.types && typeof body.types === "object" && !Array.isArray(body.types) ? body.types : {};
    if (store.upsert(body.token, { pubkey: body.pubkey, relays, types, groups })) onChange();
    return reply(200, { ok: true });
  }

  const server = createServer((req, res) => {
    const reply = (status, body) => {
      if (res.headersSent) return;
      res.writeHead(status, { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    // どこで失敗しても、決まった文言の 500 を返してサーバーは止めない
    handle(req, res, reply).catch((e) => {
      log("[notify] 登録 API でエラー", e?.message ?? e);
      reply(500, { error: "internal error" });
    });
  });
  // 遅い送り手（ヘッダーや本文を少しずつ送る）で、つなぎっぱなしにさせない
  server.headersTimeout = TIMEOUTS.headers;
  server.requestTimeout = TIMEOUTS.request;
  server.keepAliveTimeout = TIMEOUTS.keepAlive;
  server.setTimeout(TIMEOUTS.socket, (socket) => socket.destroy());
  server.maxHeadersCount = 50;
  return server;
}
