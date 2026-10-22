// アプリから通知用トークンを登録する API
//   POST   /register  { token, pubkey, relays, types }
//   DELETE /register  { token }
//   GET    /health
import { createServer } from "node:http";

const HEX64 = /^[0-9a-f]{64}$/;
const EXPO_TOKEN = /^Expo(nent)?PushToken\[[^\]]+\]$/;
const MAX_BODY = 32 * 1024;
// 登録は全体で 200 台、1 つの公開鍵に 5 台まで（誰でも登録できる状態でも、ふくらまないように）
export const MAX_DEVICES = 200;
export const MAX_PER_PUBKEY = 5;
const RELAY_MAX_LEN = 256;
const HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const IPV4 = /^\d+(\.\d+){3}$/;

/**
 * 見張るリレーとして受け付ける URL か。wss:// で、ふつうのホスト名（IP・localhost・.local は不可）だけ。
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
  if (!HOSTNAME.test(host) || IPV4.test(host)) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return false;
  return true;
}

function readJson(req) {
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
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

/**
 * @param {{ store: import("./store.js").Store, apiKey?: string, onChange: () => void, allowLocalRelays?: boolean, log?: (...a: unknown[]) => void }} opts
 */
export function createApi({ store, apiKey, onChange, allowLocalRelays = process.env.NODE_ENV === "test" || process.env.DEV_RELAY === "1", log = console.error }) {
  async function handle(req, res, reply) {
    const url = new URL(req.url ?? "/", "http://localhost");

    if (req.method === "GET" && url.pathname === "/health") {
      return reply(200, { ok: true, devices: store.registrations.size });
    }
    if (url.pathname !== "/register") return reply(404, { error: "not found" });
    if (apiKey && req.headers.authorization !== `Bearer ${apiKey}`) return reply(401, { error: "unauthorized" });

    let body;
    try {
      body = await readJson(req);
    } catch {
      return reply(400, { error: "invalid json" });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply(400, { error: "invalid json" });
    if (typeof body.token !== "string" || !EXPO_TOKEN.test(body.token)) return reply(400, { error: "invalid token" });

    if (req.method === "DELETE") {
      store.remove(body.token);
      onChange();
      return reply(200, { ok: true });
    }
    if (req.method === "POST") {
      if (typeof body.pubkey !== "string" || !HEX64.test(body.pubkey)) return reply(400, { error: "invalid pubkey" });
      const isNew = !store.registrations.has(body.token);
      if (isNew && store.registrations.size >= MAX_DEVICES) return reply(429, { error: "too many devices" });
      const sameOwner = [...store.registrations.entries()].filter(([t, r]) => r.pubkey === body.pubkey && t !== body.token).length;
      if (sameOwner >= MAX_PER_PUBKEY) return reply(429, { error: "too many devices for this pubkey" });
      const relays = Array.isArray(body.relays) ? body.relays.filter((r) => relayAllowed(r, allowLocalRelays)).slice(0, 20) : [];
      const types = body.types && typeof body.types === "object" && !Array.isArray(body.types) ? body.types : {};
      store.upsert(body.token, { pubkey: body.pubkey, relays, types });
      onChange();
      return reply(200, { ok: true });
    }
    return reply(405, { error: "method not allowed" });
  }

  return createServer((req, res) => {
    const reply = (status, body) => {
      if (res.headersSent) return;
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    // どこで失敗しても、決まった文言の 500 を返してサーバーは止めない
    handle(req, res, reply).catch((e) => {
      log("[notify] 登録 API でエラー", e?.message ?? e);
      reply(500, { error: "internal error" });
    });
  });
}
