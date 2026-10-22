import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Store } from "../src/store.js";

const PK = "a".repeat(64);

test("登録・種類ごとの宛先・削除", () => {
  const s = new Store(null);
  s.upsert("ExponentPushToken[1]", { pubkey: PK, relays: ["wss://a"], types: { dm: false } });
  s.upsert("ExponentPushToken[2]", { pubkey: PK, relays: ["wss://b"], types: {} });
  assert.deepEqual(s.tokensFor(PK, "reaction"), ["ExponentPushToken[1]", "ExponentPushToken[2]"]);
  assert.deepEqual(s.tokensFor(PK, "dm"), ["ExponentPushToken[2]"]);
  assert.deepEqual([...s.watchList().get(PK)].sort(), ["wss://a", "wss://b"]);
  s.remove("ExponentPushToken[2]");
  assert.deepEqual(s.tokensFor(PK, "dm"), []);
});

test("同じイベントは 1 回だけ", () => {
  const s = new Store(null);
  assert.equal(s.markSeen("x"), true);
  assert.equal(s.markSeen("x"), false);
});

test("ファイルに保存して読み戻す", () => {
  const dir = mkdtempSync(join(tmpdir(), "notify-"));
  const a = new Store(dir);
  a.upsert("ExponentPushToken[1]", { pubkey: PK, relays: [], types: {} });
  a.markSeen("y");
  // 書くのは 0.5 秒まとめてから。flush() で今すぐ書ける
  assert.equal(existsSync(join(dir, "state.json")), false);
  a.flush();
  assert.equal(existsSync(join(dir, "state.json")), true);
  assert.equal(existsSync(join(dir, "state.json.tmp")), false);
  const b = new Store(dir);
  assert.equal(b.registrations.size, 1);
  assert.equal(b.markSeen("y"), false);
});

test("続けて変わっても、0.5 秒後にまとめて 1 回書く", async () => {
  const dir = mkdtempSync(join(tmpdir(), "notify-"));
  const a = new Store(dir);
  for (let i = 0; i < 50; i++) a.markSeen(`k${i}`);
  assert.equal(existsSync(join(dir, "state.json")), false);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(new Store(dir).markSeen("k49"), false);
});
