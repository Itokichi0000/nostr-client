// アプリから通知用トークンを登録する API
//   POST   /register  { token, pubkey, relays, types }
//   DELETE /register  { token }
//   GET    /health
import { createServer } from "node:http";

const HEX64 = /^[0-9a-f]{64}$/;
const EXPO_TOKEN = /^Expo(nent)?PushToken\[[^\]]+\]$/;
const RELAY = /^wss?:\/\/[^\s]+$/;
const MAX_BODY = 32 * 1024;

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
 * @param {{ store: import("./store.js").Store, apiKey?: string, onChange: () => void }} opts
 */
export function createApi({ store, apiKey, onChange }) {
  return createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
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
    if (typeof body.token !== "string" || !EXPO_TOKEN.test(body.token)) return reply(400, { error: "invalid token" });

    if (req.method === "DELETE") {
      store.remove(body.token);
      onChange();
      return reply(200, { ok: true });
    }
    if (req.method === "POST") {
      if (typeof body.pubkey !== "string" || !HEX64.test(body.pubkey)) return reply(400, { error: "invalid pubkey" });
      const relays = Array.isArray(body.relays) ? body.relays.filter((r) => typeof r === "string" && RELAY.test(r)).slice(0, 20) : [];
      store.upsert(body.token, { pubkey: body.pubkey, relays, types: body.types ?? {} });
      onChange();
      return reply(200, { ok: true });
    }
    return reply(405, { error: "method not allowed" });
  });
}
