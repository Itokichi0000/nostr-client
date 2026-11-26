// localStorage に置くものの暗号化（src/lib/atRest.ts・src/lib/sealedKv.ts）と、パスワードの強さの目安（src/lib/passwordStrength.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { createSealer, isSealed, memoryKeyStore, SEALED_PREFIX, type KeyStore } from "../../src/lib/atRest";
import { passwordStrength } from "../../src/lib/passwordStrength";
import { createSealedKv, UNREADABLE_PREFIX, type KvBacking } from "../../src/lib/sealedKv";

function mapBacking(init: Record<string, string> = {}): KvBacking & { data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
    keys: () => [...data.keys()],
  };
}

const brokenStore: KeyStore = {
  get: async () => {
    throw new Error("no IndexedDB");
  },
  putIfAbsent: async () => {
    throw new Error("no IndexedDB");
  },
};

test("seal → open で元に戻り、平文は残らない・書くたびに iv が変わる", async () => {
  const s = createSealer(memoryKeyStore());
  const secret = JSON.stringify([{ pubkey: "ab".repeat(32), signerPayload: "bunker-secret-123" }]);
  const a = await s.seal(secret, "ndk-saved-sessions");
  const b = await s.seal(secret, "ndk-saved-sessions");
  assert.ok(isSealed(a) && a.startsWith(SEALED_PREFIX));
  assert.ok(!a.includes("bunker-secret-123"));
  assert.notEqual(a, b);
  assert.deepEqual(await s.open(a, "ndk-saved-sessions"), { value: secret, legacy: false });
});

test("作った鍵は取り出せない AES-GCM で、2 回目からは同じ鍵を使う", async () => {
  const store = memoryKeyStore();
  const s = createSealer(store);
  await s.seal("x", "k");
  const key = await store.get();
  assert.ok(key);
  assert.equal(key.extractable, false);
  assert.equal(key.algorithm.name, "AES-GCM");
  // 別の窓口（開き直したとき）でも、置いた鍵で開ける
  const again = createSealer(store);
  assert.equal((await again.open(await s.seal("hello", "k"), "k"))?.value, "hello");
});

test("別の置き場の名前・別の鍵・壊れた値は開けない（null）", async () => {
  const s = createSealer(memoryKeyStore());
  const sealed = await s.seal("secret", "noroshi.dm.a");
  assert.equal(await s.open(sealed, "noroshi.dm.b"), null);
  assert.equal(await createSealer(memoryKeyStore()).open(sealed, "noroshi.dm.a"), null);
  assert.equal(await s.open(SEALED_PREFIX + "AAAA", "noroshi.dm.a"), null);
  assert.equal(await s.open(SEALED_PREFIX + "!!!", "noroshi.dm.a"), null);
});

test("印のない値は前の版の平文として返す（legacy）", async () => {
  const s = createSealer(memoryKeyStore());
  assert.deepEqual(await s.open('{"a":1}', "k"), { value: '{"a":1}', legacy: true });
});

test("大きな記録（DM）も暗号化できる", async () => {
  const s = createSealer(memoryKeyStore());
  const big = "あ".repeat(300_000);
  assert.equal((await s.open(await s.seal(big, "k"), "k"))?.value, big);
});

test("鍵が用意できないときは seal が失敗する（平文で返さない）", async () => {
  const s = createSealer(brokenStore);
  await assert.rejects(s.seal("secret", "k"));
});

test("sealedKv：前の版の平文を読んで、暗号化して置き直す", async () => {
  const backing = mapBacking({ "ndk-saved-sessions": '[{"pubkey":"p","signerPayload":"sec"}]', "other.key": "plain" });
  const kv = createSealedKv(createSealer(memoryKeyStore()), backing, (k) => k.startsWith("ndk-"));
  assert.equal(kv.getItem("ndk-saved-sessions"), null);
  await kv.load();
  assert.equal(kv.loaded, true);
  assert.equal(kv.getItem("ndk-saved-sessions"), '[{"pubkey":"p","signerPayload":"sec"}]');
  await kv.flush();
  const stored = backing.data.get("ndk-saved-sessions") ?? "";
  assert.ok(isSealed(stored));
  assert.ok(!stored.includes("sec"));
  // 自分のものでない名前には触らない
  assert.equal(backing.data.get("other.key"), "plain");
});

test("sealedKv：書いたものは開き直しても読め、消したものは残らない", async () => {
  const store = memoryKeyStore();
  const backing = mapBacking();
  const kv = createSealedKv(createSealer(store), backing, (k) => k.startsWith("ndk-"));
  await kv.load();
  kv.setItem("ndk-active-pubkey", "abc");
  kv.setItem("ndk-saved-sessions", "v1");
  kv.setItem("ndk-saved-sessions", "v2");
  assert.equal(kv.getItem("ndk-saved-sessions"), "v2");
  await kv.flush();
  assert.ok(isSealed(backing.data.get("ndk-saved-sessions") ?? ""));
  const reopened = createSealedKv(createSealer(store), backing, (k) => k.startsWith("ndk-"));
  await reopened.load();
  assert.equal(reopened.getItem("ndk-saved-sessions"), "v2");
  assert.equal(reopened.getItem("ndk-active-pubkey"), "abc");
  reopened.deleteItem("ndk-active-pubkey");
  assert.equal(backing.data.has("ndk-active-pubkey"), false);
  assert.equal(reopened.getItem("ndk-active-pubkey"), null);
});

test("sealedKv：消したあとに古い書き込みが終わっても、置き直さない", async () => {
  const backing = mapBacking();
  const kv = createSealedKv(createSealer(memoryKeyStore()), backing, () => true);
  await kv.load();
  kv.setItem("ndk-saved-sessions", "secret");
  kv.deleteItem("ndk-saved-sessions");
  await kv.flush();
  assert.equal(backing.data.has("ndk-saved-sessions"), false);
});

test("sealedKv：鍵が用意できないときは平文で書かず、知らせる。前の版の平文は消さない", async () => {
  const backing = mapBacking({ "ndk-active-pubkey": "old" });
  const errors: string[] = [];
  const kv = createSealedKv(createSealer(brokenStore), backing, () => true, { onWriteError: (k) => errors.push(k) });
  await kv.load();
  await kv.flush();
  // 前の版の平文は読めて、消さない（暗号化できるようになったら置き直す）
  assert.equal(kv.getItem("ndk-active-pubkey"), "old");
  assert.equal(backing.data.get("ndk-active-pubkey"), "old");
  kv.setItem("ndk-saved-sessions", "bunker-secret");
  await kv.flush();
  assert.equal(backing.data.has("ndk-saved-sessions"), false);
  assert.equal(kv.getItem("ndk-saved-sessions"), "bunker-secret");
  assert.deepEqual(errors, ["ndk-saved-sessions"]);
});

test("sealedKv：開けない記録（IndexedDB の鍵が消えた）は使わないが、捨てずに別の名前に移して残す", async () => {
  const other = createSealer(memoryKeyStore());
  const sealed = await other.seal("ncryptsec-inside", "ndk-saved-sessions");
  const backing = mapBacking({ "ndk-saved-sessions": sealed });
  const unreadable: string[] = [];
  const kv = createSealedKv(createSealer(memoryKeyStore()), backing, (k) => k.startsWith("ndk-"), { onUnreadable: (k) => unreadable.push(k) });
  await kv.load();
  assert.equal(kv.getItem("ndk-saved-sessions"), null);
  assert.equal(backing.data.has("ndk-saved-sessions"), false);
  assert.equal(backing.data.get(UNREADABLE_PREFIX + "ndk-saved-sessions"), sealed);
  assert.deepEqual(unreadable, ["ndk-saved-sessions"]);
  // 新しく書いても、移した写しは上書きしない
  kv.setItem("ndk-saved-sessions", "new");
  await kv.flush();
  assert.equal(backing.data.get(UNREADABLE_PREFIX + "ndk-saved-sessions"), sealed);
  // 移す先も自分の名前になる置き場では、動かさずにそのまま残す
  const keep = mapBacking({ "ndk-saved-sessions": sealed });
  const all = createSealedKv(createSealer(memoryKeyStore()), keep, () => true);
  await all.load();
  assert.equal(keep.data.get("ndk-saved-sessions"), sealed);
});

test("sealedKv：切り離したあとの書き込み・消すことは、メモリーの中だけ（開き終わらないまま進んだとき）", async () => {
  const store = memoryKeyStore();
  const backing = mapBacking({ "ndk-saved-sessions": await createSealer(store).seal("real", "ndk-saved-sessions") });
  const kv = createSealedKv(createSealer(store), backing, () => true);
  kv.detach();
  kv.setItem("ndk-saved-sessions", "[]");
  kv.setItem("ndk-active-pubkey", "x");
  kv.deleteItem("ndk-saved-sessions");
  await kv.flush();
  assert.equal(kv.getItem("ndk-active-pubkey"), "x");
  assert.equal(backing.data.has("ndk-active-pubkey"), false);
  assert.ok(isSealed(backing.data.get("ndk-saved-sessions") ?? ""));
});

test("sealedKv：置き直せなかった前の版の平文は、次に開いたときにまた置き直す", async () => {
  const backing = mapBacking({ "ndk-active-pubkey": "old" });
  const first = createSealedKv(createSealer(brokenStore), backing, () => true);
  await first.load();
  await first.flush();
  assert.equal(backing.data.get("ndk-active-pubkey"), "old");
  const next = createSealedKv(createSealer(memoryKeyStore()), backing, () => true);
  await next.load();
  await next.flush();
  assert.ok(isSealed(backing.data.get("ndk-active-pubkey") ?? ""));
  assert.equal(next.getItem("ndk-active-pubkey"), "old");
});

test("sealedKv：ほかのタブが書いたものを reload で読む", async () => {
  const store = memoryKeyStore();
  const backing = mapBacking();
  const a = createSealedKv(createSealer(store), backing, () => true);
  const b = createSealedKv(createSealer(store), backing, () => true);
  await a.load();
  await b.load();
  a.setItem("ndk-saved-sessions", "from-a");
  await a.flush();
  assert.equal(b.getItem("ndk-saved-sessions"), null);
  await b.reload("ndk-saved-sessions");
  assert.equal(b.getItem("ndk-saved-sessions"), "from-a");
  a.deleteItem("ndk-saved-sessions");
  await b.reload(null);
  assert.equal(b.getItem("ndk-saved-sessions"), null);
});

test("パスワードの強さの目安", () => {
  assert.equal(passwordStrength("short", 12), "short");
  assert.equal(passwordStrength("aaaaaaaaaaaa", 12), "weak");
  assert.equal(passwordStrength("abcdefghijkl", 12), "weak");
  assert.equal(passwordStrength("abcdefghij12", 12), "fair");
  assert.equal(passwordStrength("correct horse battery", 12), "strong");
  assert.equal(passwordStrength("Tr0ub4dor&3xyzab", 12), "strong");
});
