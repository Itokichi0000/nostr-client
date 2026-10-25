// ntfy（https://ntfy.sh）に通知を送る。Apple Developer Program なしで iPhone に届けるための方式。
// iPhone の ntfy アプリで同じトピックを購読しておくと、ntfy のアプリから通知が届く。
// トピック名を知っている人は誰でも読めるので、推測されない長い名前にする（DM の本文は載せない）
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { nip19 } from "@nostr-dev-kit/ndk";

// ntfy はタグ名を絵文字にして通知の頭に出す（https://docs.ntfy.sh/emojis/）
const TAGS = { reaction: "heart", reply: "speech_balloon", mention: "bell", repost: "repeat", zap: "zap", dm: "envelope" };
const PRIORITY = { dm: 4, zap: 4, reply: 4, mention: 4, reaction: 3, repost: 3 };

/** npub1… か 64 桁の hex を hex にする。読めなければ null */
export function toHexPubkey(input) {
  const s = String(input ?? "").trim();
  if (/^[0-9a-f]{64}$/i.test(s)) return s.toLowerCase();
  try {
    const decoded = nip19.decode(s);
    if (decoded.type === "npub") return decoded.data;
    if (decoded.type === "nprofile") return decoded.data.pubkey;
  } catch {
    // 下で null を返す
  }
  return null;
}

/** .env に書かれていなければ、推測されないトピック名を作って data/ に覚えておく */
export function ntfyTopic(configured, dataDir) {
  if (configured) return configured;
  const file = join(dataDir, "ntfy-topic.txt");
  try {
    const saved = readFileSync(file, "utf8").trim();
    if (saved) return saved;
  } catch {
    // まだない
  }
  const topic = `noroshi-${randomBytes(12).toString("hex")}`;
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  // トピック名を知っている人は通知を読めるので、このパソコンのほかの利用者には読ませない
  writeFileSync(file, `${topic}\n`, { mode: 0o600 });
  return topic;
}

/**
 * 通知 1 件を ntfy の JSON 形式にする。url（/thread/… など）はアプリを開くリンクにする
 * @param {{ type: string, title: string, body: string, url: string }} message
 * @param {{ topic: string, scheme?: string }} opts
 */
export function ntfyPayload(message, { topic, scheme }) {
  return {
    topic,
    title: message.title,
    // 2 行目がない通知（引用元が取れなかった いいね など）でも、本文が空だと ntfy は「triggered」と出すので補う
    message: message.body || "タップして開く",
    tags: [TAGS[message.type] ?? "bell"],
    priority: PRIORITY[message.type] ?? 3,
    ...(scheme ? { click: `${scheme}://${message.url.replace(/^\//, "")}` } : {}),
  };
}

/**
 * @param {{ server?: string, topic: string, token?: string, scheme?: string, fetchImpl?: typeof fetch, log?: (...a: unknown[]) => void }} opts
 */
export function createNtfySender({ server = "https://ntfy.sh", topic, token, scheme, fetchImpl = fetch, log = console.log }) {
  const base = server.replace(/\/+$/, "");
  /** @param {{ type: string, title: string, body: string, url: string }} message */
  return async function deliver(message) {
    const res = await fetchImpl(base, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(ntfyPayload(message, { topic, scheme })),
      // ntfy が返事をしないときに、ほかの通知まで止めない
      signal: AbortSignal.timeout(10_000),
    }).catch((e) => {
      log(`[ntfy] 送れませんでした：${e.message}`);
      return null;
    });
    if (res && !res.ok) log(`[ntfy] ${base} が ${res.status} を返しました`);
  };
}
