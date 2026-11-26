import assert from "node:assert/strict";
import { test } from "node:test";

import { installPinnedWebSocket, publicOnlyDispatcher, publicOnlyLookup } from "../src/pinned.js";

/** 名前引きのまね：rebind.example は、2 回目から家の中のアドレスを返す（DNS リバインディング） */
function fakeResolve() {
  let n = 0;
  return (host, opts, cb) => {
    if (host === "rebind.example") {
      n += 1;
      return cb(null, [{ address: n === 1 ? "93.184.216.34" : "127.0.0.1", family: 4 }]);
    }
    if (host === "mixed.example") return cb(null, [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.5", family: 4 }]);
    if (host === "relay.home") return cb(null, [{ address: "192.168.1.9", family: 4 }]);
    if (host === "none.example") return cb(null, []);
    return cb(null, [{ address: "2606:4700::1111", family: 6 }]);
  };
}

const ask = (lookup, host, opts = {}) => new Promise((resolve) => lookup(host, opts, (err, address, family) => resolve({ err, address, family })));

test("つなぐときの名前引きで、家の中・このパソコンのアドレスならつながない", async () => {
  const lookup = publicOnlyLookup({ resolve: fakeResolve(), allowHosts: ["relay.home"] });
  // 1 回目（受け付けるときの確かめ）は公開のアドレスでも、つなぐとき（2 回目）に家の中を返したら断る
  assert.equal((await ask(lookup, "rebind.example")).err, null);
  const second = await ask(lookup, "rebind.example");
  assert.equal(second.err?.code, "ENOTPUBLIC");
  // 答えのどれか 1 つでも家の中なら断る・答えがなければ断る
  assert.equal((await ask(lookup, "mixed.example")).err?.code, "ENOTPUBLIC");
  assert.equal((await ask(lookup, "none.example")).err?.code, "ENOTPUBLIC");
  // 持ち主が .env に書いた名前は、家の中でもつなぐ
  assert.deepEqual(await ask(lookup, "relay.home"), { err: null, address: "192.168.1.9", family: 4 });
  // all のときは並びで返す（net.connect の autoSelectFamily）
  const all = await ask(lookup, "yabu.me", { all: true });
  assert.deepEqual(all.address, [{ address: "2606:4700::1111", family: 6 }]);
  assert.deepEqual(await ask(lookup, "yabu.me"), { err: null, address: "2606:4700::1111", family: 6 });
});

test("fetch・WebSocket は、つなぐときに家の中のアドレスを断る dispatcher を使う", async () => {
  const dispatcher = publicOnlyDispatcher({ resolve: (host, opts, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]) });
  assert.ok(dispatcher, "この Node では dispatcher を作れる");
  await assert.rejects(
    fetch("https://pinned-test.example/", { dispatcher }),
    (e) => e?.cause?.code === "ENOTPUBLIC",
  );
  const Native = globalThis.WebSocket;
  try {
    assert.equal(installPinnedWebSocket({ log: () => {} }), true);
    assert.notEqual(globalThis.WebSocket, Native);
    assert.equal(globalThis.WebSocket.pinned, true);
    // 2 回目は差し替えたものをそのまま使う
    assert.equal(installPinnedWebSocket({ log: () => {} }), true);
  } finally {
    globalThis.WebSocket = Native;
  }
});
