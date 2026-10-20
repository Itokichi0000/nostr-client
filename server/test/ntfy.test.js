import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { inboxFromEvents } from "../src/inbox.js";
import { createNtfySender, ntfyPayload, ntfyTopic, toHexPubkey } from "../src/ntfy.js";

const HEX = "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d";
const NPUB = "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6";

test("npub と hex を hex にする", () => {
  assert.equal(toHexPubkey(NPUB), HEX);
  assert.equal(toHexPubkey(HEX.toUpperCase()), HEX);
  assert.equal(toHexPubkey("nsec1abc"), null);
  assert.equal(toHexPubkey(""), null);
});

test("トピック名は書いてあればそれを使い、なければ作って覚える", () => {
  const dir = mkdtempSync(join(tmpdir(), "ntfy-"));
  assert.equal(ntfyTopic("my-topic", dir), "my-topic");
  const made = ntfyTopic("", dir);
  assert.match(made, /^noroshi-[0-9a-f]{24}$/);
  assert.equal(ntfyTopic(undefined, dir), made);
  assert.equal(readFileSync(join(dir, "ntfy-topic.txt"), "utf8").trim(), made);
});

test("通知を ntfy の形にする（タップでアプリを開く）", () => {
  const p = ntfyPayload(
    { type: "zap", title: "lnとむさんから2,100 satsのZap", body: "「ありがとう」", url: "/thread/abc" },
    { topic: "t", scheme: "satsosnostr" },
  );
  assert.deepEqual(p, {
    topic: "t",
    title: "lnとむさんから2,100 satsのZap",
    message: "「ありがとう」",
    tags: ["zap"],
    priority: 4,
    click: "satsosnostr://thread/abc",
  });
  const dm = ntfyPayload({ type: "dm", title: "新しいDMが届きました", body: "", url: "/dm" }, { topic: "t" });
  assert.equal(dm.message, "タップして開く");
  assert.equal(dm.click, undefined);
});

test("ntfy へ JSON で送る（トークンがあれば付ける）", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200 };
  };
  const deliver = createNtfySender({ server: "https://ntfy.example/", topic: "t", token: "tk_x", fetchImpl, log: () => {} });
  await deliver({ type: "reaction", title: "a", body: "b", url: "/alerts" });
  assert.equal(calls[0].url, "https://ntfy.example");
  assert.equal(calls[0].init.headers.Authorization, "Bearer tk_x");
  assert.equal(JSON.parse(calls[0].init.body).topic, "t");
});

test("送れなくても落ちない", async () => {
  const logs = [];
  const deliver = createNtfySender({ topic: "t", fetchImpl: async () => { throw new Error("offline"); }, log: (m) => logs.push(m) });
  await deliver({ type: "reaction", title: "a", body: "", url: "/alerts" });
  assert.match(logs[0], /offline/);
});

test("受け取りリレー：NIP-65 の read と DM 用リレー", () => {
  const relays = inboxFromEvents(
    { tags: [["r", "wss://a"], ["r", "wss://w", "write"], ["r", "wss://r", "read"], ["r", "https://bad"]] },
    { tags: [["relay", "wss://dm"], ["relay", "wss://a"]] },
  );
  assert.deepEqual(relays, ["wss://a", "wss://r", "wss://dm"]);
  assert.deepEqual(inboxFromEvents(null, null), []);
});
