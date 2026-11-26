// Zap レシート（kind 9735）の出どころを確かめる。
// NIP-57 では、レシートは受け取る人の LNURL サーバー（lud16 / lud06 の先）が署名する。
// その nostrPubkey（/.well-known/lnurlp/<name> の応答）を取っておき、レシートの pubkey と比べる。
// 確かめられなかったとき（kind 0 や LNURL が取れない）は null を返し、通知は金額と名前を出さない形にする
import { promises as dns } from "node:dns";

import { HEX64 } from "./format.js";
import { isPrivateAddress } from "./http.js";
import { publicOnlyDispatcher } from "./pinned.js";
import { fetchLatestVerified } from "./verify.js";

const TTL = 3600 * 1000; // 取れた nostrPubkey は 1 時間おぼえる
const RETRY = 10 * 60 * 1000; // 取れなかったときは 10 分たったら取り直す
const FETCH_MS = 5000;
const MAX_BODY = 64 * 1024;
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const IPV4 = /^\d+(\.\d+){3}$/;
const publicHost = (host) => HOST.test(host) && !IPV4.test(host) && !host.endsWith(".local") && !host.endsWith(".localhost");

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

/** bech32（LNURL は URL を bech32 にしたもの）を読む。壊れていれば null */
export function bech32Decode(input) {
  const s = String(input ?? "");
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return null;
  const str = s.toLowerCase();
  const pos = str.lastIndexOf("1");
  if (pos < 1 || pos + 7 > str.length || str.length > 2000) return null;
  const prefix = str.slice(0, pos);
  const words = [];
  for (const c of str.slice(pos + 1)) {
    const v = CHARSET.indexOf(c);
    if (v < 0) return null;
    words.push(v);
  }
  if (polymod([...expand(prefix), ...words]) !== 1) return null;
  const data = words.slice(0, -6);
  // 5 ビットの並びを 8 ビットに戻す
  const bytes = [];
  let acc = 0;
  let bits = 0;
  for (const w of data) {
    acc = (acc << 5) | w;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  return { prefix, bytes: Uint8Array.from(bytes) };
}

function expand(prefix) {
  const out = [];
  for (const c of prefix) out.push(c.charCodeAt(0) >> 5);
  out.push(0);
  for (const c of prefix) out.push(c.charCodeAt(0) & 31);
  return out;
}

function polymod(values) {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= GEN[i];
  }
  return chk >>> 0;
}

/** プロフィール（kind 0）の lud16 / lud06 から、LNURL の取り先（https のみ）を作る。作れなければ null */
export function lnurlEndpoint({ lud16, lud06 } = {}) {
  let url = null;
  if (typeof lud16 === "string" && lud16.length <= 320) {
    const m = /^([^@\s/]+)@([^@\s/]+)$/.exec(lud16.trim());
    if (m && publicHost(m[2].toLowerCase())) url = `https://${m[2].toLowerCase()}/.well-known/lnurlp/${encodeURIComponent(m[1])}`;
  }
  if (!url && typeof lud06 === "string") {
    const decoded = bech32Decode(lud06.trim());
    if (decoded?.prefix === "lnurl") url = new TextDecoder().decode(decoded.bytes);
  }
  if (!url) return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !publicHost(u.hostname) || u.username || u.password) return null;
  // ポートは 443 だけ（家の中の機械のほかのサービスに向けさせない）
  if (u.port && u.port !== "443") return null;
  return u.toString();
}

const defaultLookup = (host) => dns.lookup(host, { all: true, verbatim: true });

/** 名前を引いて、行き先がすべて公開のアドレスなら true（引けなければ false） */
async function resolvesPublic(host, lookup) {
  try {
    const addrs = await lookup(host);
    return addrs.length > 0 && addrs.every((a) => !isPrivateAddress(a.address));
  } catch {
    return false;
  }
}

/** つなぐときにも行き先を確かめる（名前を確かめたあとで、行き先を家の中に変えさせない。pinned.js） */
let pinned;
function pinnedFetch(url, init) {
  pinned ??= publicOnlyDispatcher() ?? null;
  return fetch(url, pinned ? { ...init, dispatcher: pinned } : init);
}

/** 本文を上限まで読む。超えたら読むのをやめてエラー（大きな返事を全部読み込まない） */
export async function readCapped(res, max) {
  if (Number(res.headers?.get?.("content-length") ?? 0) > max) throw new Error("応答が大きすぎます");
  if (!res.body?.getReader) {
    const text = await res.text();
    if (text.length > max) throw new Error("応答が大きすぎます");
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new Error("応答が大きすぎます");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * @param {{ fetchImpl?: typeof fetch, now?: () => number, log?: (...a: unknown[]) => void, fetchLatest?: (ndk: unknown, filter: object) => Promise<object | null> }} opts
 */
export function createZapVerifier({ fetchImpl = pinnedFetch, now = Date.now, log = () => {}, fetchLatest = fetchLatestVerified, lookup = defaultLookup } = {}) {
  /** @type {Map<string, { pubkey: string | null, at: number }>} */
  const cache = new Map();

  /**
   * 受け取る人の LNURL サーバーの nostrPubkey。確かめられなければ null。
   * opts.relaySet：プロフィールを読むリレー（サーバーの決めたリレーだけ。登録で足されたリレーに、ほかの人のことを聞かない）
   */
  async function providerPubkey(ndk, owner, opts) {
    const hit = cache.get(owner);
    if (hit && hit.at > now() - (hit.pubkey ? TTL : RETRY)) return hit.pubkey;
    let pubkey = null;
    try {
      const ev = await fetchLatest(ndk, { kinds: [0], authors: [owner] }, opts);
      const profile = JSON.parse(ev?.pubkey === owner ? ev.content : "{}");
      const endpoint = lnurlEndpoint(profile ?? {});
      // 名前の行き先が家の中・このパソコンのアドレスなら取りに行かない（127.0.0.1.nip.io のような名前で向けさせない）
      if (endpoint && !(await resolvesPublic(new URL(endpoint).hostname, lookup))) throw new Error("家の中のアドレスに向いています");
      if (endpoint) {
        // 転送（redirect）は受けない（公開の URL から、家の中の機械やこのパソコンに向けられないように）
        const res = await fetchImpl(endpoint, { headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(FETCH_MS) });
        const text = res.ok ? await readCapped(res, MAX_BODY) : "";
        const json = JSON.parse(text || "{}");
        if (json && json.allowsNostr !== false && typeof json.nostrPubkey === "string" && HEX64.test(json.nostrPubkey)) pubkey = json.nostrPubkey;
      }
    } catch (e) {
      log(`[zap] ${owner.slice(0, 8)}… の LNURL を確かめられませんでした：${e?.message ?? e}`);
    }
    cache.set(owner, { pubkey, at: now() });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return pubkey;
  }

  return { providerPubkey, cache };
}
