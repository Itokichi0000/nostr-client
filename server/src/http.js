// アプリから通知用トークンを登録する API
//   POST   /register  { token, pubkey, relays, types, marmotGroups? }   NIP-98（kind 27235）で pubkey の持ち主だと示す
//   DELETE /register  { token }
//   GET    /health
//
// 守っていること：
// - 登録できるのは、その公開鍵の秘密鍵を持っている人だけ（NIP-98 の署名。だれかの公開鍵で登録して通知を横取り・
//   その人の登録の枠を埋める、をさせない）。API_KEY（X-Api-Key）は追加の合言葉。アプリに入るので秘密にはならない
// - ブラウザからの登録は受けない（Origin のある要求・JSON でない要求は断る。開いたページから勝手に登録させない）
// - 見張るリレーは wss:// の公開ホスト（名前を引いて、家の中・このパソコンのアドレスなら断る）、ポートは 443 だけ
// - 同じ所からの要求は 1 分に 20 回まで。見張るリレーの数は全体で 50 個まで
// - ALLOWED_PUBKEYS を書くと、その公開鍵だけが登録できる（鍵はだれでも作れるので、書かないと知らない人が登録の枠を埋められる）
// - リバースプロキシの後ろでは TRUST_PROXY=1 にすると、回数の上限を X-Forwarded-For の右端（プロキシが足したもの）で数える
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
  if (kind === 4) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (kind === 6) {
    const s = address.toLowerCase();
    if (s === "::" || s === "::1") return true;
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    if (s.startsWith("::")) return true;
    const first = parseInt(s.split(":")[0] || "0", 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
  }
  return true;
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
 * 家の中の IP（192.168.x.x など）を直に書いた Host だけ。ふつうのホスト名は、送り手が書いた Host を信じることになるので作らない
 */
export function localRegisterUrls(hostHeader) {
  if (typeof hostHeader !== "string" || hostHeader.length === 0 || hostHeader.length > 300) return [];
  let host;
  try {
    host = new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return [];
  }
  const bare = host.replace(/^\[|\]$/g, "");
  const local = host === "localhost" || (isIP(bare) !== 0 && isPrivateAddress(bare));
  if (!local) return [];
  return [`https://${hostHeader}/register`, `http://${hostHeader}/register`];
}

/** 回数を数える相手。プロキシの後ろでは、プロキシが足した X-Forwarded-For の右端（左のほうは送り手が書ける） */
export function clientAddress(req, trustProxy) {
  const forwarded = req.headers["x-forwarded-for"];
  if (trustProxy && typeof forwarded === "string") {
    const last = forwarded.split(",").at(-1)?.trim();
    if (last && last.length <= 64) return last;
  }
  return req.socket.remoteAddress ?? "";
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
 *   trustProxy?: boolean,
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
  trustProxy = process.env.TRUST_PROXY === "1",
  log = console.error,
}) {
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
    list.push(t);
    hits.set(ip, list);
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.at(-1) <= t - 60_000) hits.delete(k);
    return list.length > ratePerMinute;
  }

  /** ほかの端末がすでに見張らせているリレーと合わせて、全体の上限と、その公開鍵の上限におさまる分だけ */
  function capRelays(token, relays, pubkey) {
    const others = new Set();
    const mine = new Set();
    for (const [t, r] of store.registrations) {
      if (t === token) continue;
      r.relays.forEach((u) => others.add(u));
      if (r.pubkey === pubkey) r.relays.forEach((u) => mine.add(u));
    }
    const out = [];
    for (const url of relays) {
      if (out.includes(url)) continue;
      if (!others.has(url) && others.size + out.filter((u) => !others.has(u)).length >= MAX_EXTRA_RELAYS) continue;
      if (!mine.has(url) && mine.size + out.filter((u) => !mine.has(u)).length >= MAX_RELAYS_PER_PUBKEY) continue;
      out.push(url);
    }
    return out;
  }

  async function handle(req, res, reply) {
    const url = new URL(req.url ?? "/", "http://localhost");

    if (req.method === "GET" && url.pathname === "/health") return reply(200, { ok: true });
    if (url.pathname !== "/register" || !registration) return reply(404, { error: "not found" });
    if (tooMany(clientAddress(req, trustProxy))) return reply(429, { error: "too many requests" });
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

    if (req.method === "DELETE") {
      // 端末のトークンを知っているのは、その端末（と Expo）だけ
      if (store.remove(body.token)) onChange();
      return reply(200, { ok: true });
    }
    if (req.method === "POST") {
      if (typeof body.pubkey !== "string" || !HEX64.test(body.pubkey)) return reply(400, { error: "invalid pubkey" });
      // u は PUBLIC_URL（外から見える URL）に向けた署名だけ。PUBLIC_URL がないときは、Host が このパソコン・家の中の IP のときだけ
      // Host から作る（Host は送り手が書けるので、ほかのサイト（evil.example）に向けて書かせた署名を Host: evil.example で通させない）
      const urls = publicUrl ? [`${publicUrl.replace(/\/+$/, "")}/register`] : localRegisterUrls(req.headers.host);
      if (urls.length === 0) {
        warnPublicUrl();
        return reply(401, { error: "nip-98 auth required (PUBLIC_URL is not set)" });
      }
      const signer = verifyNip98(req.headers.authorization, {
        method: "POST",
        urls,
        body: raw,
        nowSec: Math.floor(now() / 1000),
        seen: seenAuth,
      });
      if (signer !== body.pubkey) return reply(401, { error: "nip-98 auth required" });
      if (allowed && !allowed.has(body.pubkey)) return reply(403, { error: "this pubkey is not allowed" });
      const isNew = !store.registrations.has(body.token);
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
      const accepted = capRelays(body.token, checked.filter(Boolean), body.pubkey);
      const relays = accepted.filter((r) => shaped.includes(r));
      const groups = groupShapes.map((g) => ({ h: g.h, relays: g.relays.filter((r) => accepted.includes(r)) })).filter((g) => g.relays.length > 0);
      const types = body.types && typeof body.types === "object" && !Array.isArray(body.types) ? body.types : {};
      if (store.upsert(body.token, { pubkey: body.pubkey, relays, types, groups })) onChange();
      return reply(200, { ok: true });
    }
    return reply(405, { error: "method not allowed" });
  }

  return createServer((req, res) => {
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
}
