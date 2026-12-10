// Tor（第 1 段）：関所の決まり（src/nostr/tor/torMath.ts）・関所の状態（gate.ts）・.onion のリレーの URL（src/lib/relayUrl.ts）・
// Mac アプリの本体が Tor に通すときの SOCKS5（desktop/netguard.js）
import assert from "node:assert/strict";
import net from "node:net";
import { createRequire } from "node:module";
import { test } from "node:test";

import { isOnionRelayUrl, isSafeRelayUrl } from "../../src/lib/relayUrl";
import { closeDisallowedSockets, decideNow, hasDirectLeak, liveRouteOf, setGate, torGateClosed, trackSocket } from "../../src/nostr/tor/gate";
import {
  chipTone,
  cleanStatus,
  decide,
  gateFromStatus,
  GATE_OFF,
  isOnionHost,
  isValidOnionV3,
  relayVia,
  type GateState,
} from "../../src/nostr/tor/torMath";

const ONION = "2gzyxa5ihm7nsggfxnu52rck2vv4rvmdlkiu3zzui5du4xyclen53wid.onion";
const ON_STARTING: GateState = { enabled: true, phase: "starting", routes: { websocket: false, fetch: false } };
const ON_CONNECTED: GateState = { enabled: true, phase: "connected", routes: { websocket: true, fetch: true } };
const ON_PARTIAL: GateState = { enabled: true, phase: "connected", routes: { websocket: true, fetch: false } };

test(".onion の名前を見分ける（v3 は 56 文字の base32）", () => {
  assert.equal(isOnionHost(ONION), true);
  assert.equal(isOnionHost("ONION.example.onion."), true);
  assert.equal(isOnionHost("relay.damus.io"), false);
  assert.equal(isOnionHost("onion.example.com"), false);
  assert.equal(isValidOnionV3(ONION), true);
  assert.equal(isValidOnionV3(`relay.${ONION}`), true);
  // v2（16 文字）・文字の違うもの
  assert.equal(isValidOnionV3("expyuzz4wqqyqhjn.onion"), false);
  assert.equal(isValidOnionV3(`${"1".repeat(56)}.onion`), false);
});

test("関所：Tor がオフなら、ふつうの通信は通し、.onion は止める（DNS に名前を漏らさない）", () => {
  assert.deepEqual(decide("wss://relay.damus.io", "websocket", GATE_OFF), { allow: true, route: "direct" });
  assert.deepEqual(decide("https://example.com/a", "fetch", GATE_OFF), { allow: true, route: "direct" });
  assert.deepEqual(decide(`ws://${ONION}`, "websocket", GATE_OFF), { allow: false, reason: "onion-needs-tor" });
  assert.deepEqual(decide(`https://${ONION}/x`, "fetch", GATE_OFF), { allow: false, reason: "onion-needs-tor" });
});

test("関所：Tor をオンにしたら、つながるまで外への通信を 1 つも通さない（閉じたほうに倒す）", () => {
  for (const url of ["wss://relay.damus.io", "ws://localhost:7777", "https://nostr.build/x.png", "http://127.0.0.1/", `ws://${ONION}`]) {
    assert.deepEqual(decide(url, "websocket", ON_STARTING), { allow: false, reason: "tor-not-ready" }, url);
    assert.deepEqual(decide(url, "fetch", ON_STARTING), { allow: false, reason: "tor-not-ready" }, url);
  }
  // 失敗したあとも閉じたまま
  assert.equal(decide("wss://relay.damus.io", "websocket", { ...ON_STARTING, phase: "failed" }).allow, false);
  // 読めない URL も止める
  assert.deepEqual(decide("https://exa mple.com", "fetch", ON_STARTING), { allow: false, reason: "bad-url" });
  assert.deepEqual(decide("https://exa mple.com", "fetch", ON_CONNECTED), { allow: false, reason: "bad-url" });
});

test("関所：外へ出ない読み込み（同じ画面の中・blob: など）は、オンのあいだも止めない", () => {
  for (const url of ["/_expo/static/a.js", "a.png", "blob:app://noroshi/1", "data:text/plain,x", "app://noroshi/icons/a.png", "file:///tmp/a"]) {
    assert.deepEqual(decide(url, "fetch", ON_STARTING), { allow: true, route: "local" }, url);
  }
  // 同じ場所（Web 版の自動の確認のサーバー）は外への通信に数えない。違う番号は外
  assert.deepEqual(decide("http://localhost:8081/blossom/upload", "fetch", ON_STARTING, "http://localhost:8081"), { allow: true, route: "local" });
  assert.equal(decide("http://localhost:8082/x", "fetch", ON_STARTING, "http://localhost:8081").allow, false);
  // origin の頭だけ同じ別の場所は外
  assert.equal(decide("http://localhost:80811/x", "fetch", ON_STARTING, "http://localhost:8081").allow, false);
});

test("関所：つながったら、Tor を通る道だけを通す（通らない道は止める）", () => {
  assert.deepEqual(decide("wss://relay.damus.io", "websocket", ON_CONNECTED), { allow: true, route: "tor" });
  assert.deepEqual(decide(`ws://${ONION}`, "websocket", ON_CONNECTED), { allow: true, route: "onion" });
  assert.deepEqual(decide("https://nostr.build/x.png", "fetch", ON_CONNECTED), { allow: true, route: "tor" });
  assert.deepEqual(decide("https://nostr.build/x.png", "fetch", ON_PARTIAL), { allow: false, reason: "not-routed" });
});

test("窓口のようすを確かめる（知らない形は閉じたほうに倒す）", () => {
  assert.deepEqual(gateFromStatus(cleanStatus(null)), GATE_OFF);
  assert.equal(cleanStatus({ enabled: true, phase: "weird" }).phase, "failed");
  assert.equal(cleanStatus({ enabled: true, phase: "off" }).phase, "starting");
  assert.equal(cleanStatus({ enabled: false, phase: "connected" }).phase, "off");
  // routes は true と書いてあるときだけ
  assert.deepEqual(cleanStatus({ enabled: true, phase: "connected", routes: { websocket: 1, fetch: "yes" } }).routes, { websocket: false, fetch: false });
  assert.equal(cleanStatus({ enabled: true, phase: "connected", progress: 12 }).progress, 100);
  assert.equal(cleanStatus({ enabled: true, phase: "starting", progress: 300 }).progress, 100);
});

test("ホームの札の色・リレーの道（#115）", () => {
  assert.equal(chipTone(GATE_OFF, false), "off");
  assert.equal(chipTone(ON_STARTING, false), "waiting");
  assert.equal(chipTone(ON_CONNECTED, false), "tor");
  assert.equal(chipTone(ON_CONNECTED, true), "leak");
  assert.equal(chipTone(ON_CONNECTED, false, "proxy-not-applied"), "leak");
  assert.equal(relayVia("wss://relay.damus.io", ON_CONNECTED), "tor");
  assert.equal(relayVia(`ws://${ONION}`, ON_CONNECTED), "onion");
  assert.equal(relayVia("wss://relay.damus.io", ON_STARTING), "blocked");
  assert.equal(relayVia("wss://relay.damus.io", ON_CONNECTED, "direct"), "direct");
  assert.equal(relayVia("wss://relay.damus.io", GATE_OFF), "direct");
});

test("関所の状態：オンにした瞬間に開いていたふつうの接続を閉じ、つながったら Tor の道と覚える", () => {
  setGate(GATE_OFF);
  const closed: string[] = [];
  const a = {};
  trackSocket(a, "wss://relay.damus.io/", "direct", () => closed.push("a"));
  assert.equal(liveRouteOf("wss://relay.damus.io"), "direct");
  assert.equal(hasDirectLeak(), false);
  // オンにした（まだつながっていない）：関所は閉じ、ふつうの接続は閉じる
  setGate(ON_STARTING);
  assert.equal(torGateClosed(), true);
  assert.equal(decideNow("wss://relay.damus.io", "websocket").allow, false);
  closeDisallowedSockets();
  assert.deepEqual(closed, ["a"]);
  assert.equal(liveRouteOf("wss://relay.damus.io"), undefined);
  // つながった：Tor の道で開いた接続は残す
  setGate(ON_CONNECTED);
  const b = {};
  trackSocket(b, "wss://relay.damus.io", "tor", () => closed.push("b"));
  closeDisallowedSockets();
  assert.deepEqual(closed, ["a"]);
  assert.equal(liveRouteOf("wss://relay.damus.io/"), "tor");
  // 万一ふつうの道の接続が残っていたら、漏れとして知らせる
  const c = {};
  trackSocket(c, "wss://nos.lol", "direct", () => closed.push("c"));
  assert.equal(hasDirectLeak(), true);
  closeDisallowedSockets();
  assert.deepEqual(closed, ["a", "c"]);
  assert.equal(hasDirectLeak(), false);
  // Tor が切れた：Tor の接続も閉じる
  setGate({ ...ON_CONNECTED, phase: "failed" });
  closeDisallowedSockets();
  assert.deepEqual(closed, ["a", "c", "b"]);
  setGate(GATE_OFF);
});

test(".onion のリレーは Tor をオンにしているときだけ（自分で設定したものでも）。ws:// でもよい", () => {
  const ws = `ws://${ONION}`;
  const wss = `wss://${ONION}/`;
  assert.equal(isOnionRelayUrl(ws), true);
  assert.equal(isOnionRelayUrl(wss), true);
  assert.equal(isOnionRelayUrl("ws://expyuzz4wqqyqhjn.onion"), false);
  assert.equal(isOnionRelayUrl(`http://${ONION}`), false);
  assert.equal(isOnionRelayUrl(`ws://user:pw@${ONION}`), false);
  assert.equal(isSafeRelayUrl(ws), false);
  assert.equal(isSafeRelayUrl(ws, [ws]), false);
  assert.equal(isSafeRelayUrl(wss, [wss]), false);
  assert.equal(isSafeRelayUrl(ws, [], { onion: true }), true);
  assert.equal(isSafeRelayUrl(wss, [], { onion: true }), true);
  assert.equal(isSafeRelayUrl("ws://expyuzz4wqqyqhjn.onion", [], { onion: true }), false);
  // ふつうのリレーの決まりは変わらない（ws:// は自分で設定したものだけ・家の中はつながない）
  assert.equal(isSafeRelayUrl("wss://relay.damus.io", [], { onion: true }), true);
  assert.equal(isSafeRelayUrl("ws://relay.damus.io", [], { onion: true }), false);
  assert.equal(isSafeRelayUrl("wss://192.168.1.2", [], { onion: true }), false);
  assert.equal(isSafeRelayUrl("ws://192.168.1.2", ["ws://192.168.1.2"]), true);
});

// ─── Mac アプリの本体の SOCKS5（desktop/netguard.js） ─────────────────────

const require = createRequire(import.meta.url);
const { socksConnect, socksHostAllowed, pinnedRequest } = require("../../desktop/netguard.js") as {
  socksConnect: (p: { host: string; port: number }, host: string, port: number, o?: { timeoutMs?: number }) => Promise<net.Socket>;
  socksHostAllowed: (h: string) => boolean;
  pinnedRequest: (url: string, o: Record<string, unknown>) => Promise<unknown>;
};

/** まねの SOCKS5：頼まれた名前を覚え、echo のサーバーにつなぐ */
async function fakeSocks(echoPort: number) {
  const asked: { atyp: number; host: string; port: number }[] = [];
  const server = net.createServer((sock) => {
    let stage = 0;
    let buf = Buffer.alloc(0);
    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 0 && buf.length >= 3) {
        buf = buf.subarray(2 + buf[1]);
        stage = 1;
        sock.write(Buffer.from([5, 0]));
      }
      if (stage === 1 && buf.length >= 5) {
        const atyp = buf[3];
        const len = buf[4];
        if (buf.length < 5 + len + 2) return;
        const host = buf.subarray(5, 5 + len).toString();
        const port = buf.readUInt16BE(5 + len);
        asked.push({ atyp, host, port });
        stage = 2;
        const up = net.connect(echoPort, "127.0.0.1", () => {
          sock.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          sock.pipe(up).pipe(sock);
        });
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return { server, asked, port: (server.address() as net.AddressInfo).port };
}

test("Mac アプリの本体：Tor の SOCKS5 には名前のまま渡す（このパソコンで名前を引かない）", async () => {
  const echo = net.createServer((s) => s.pipe(s));
  await new Promise<void>((r) => echo.listen(0, "127.0.0.1", () => r()));
  const socks = await fakeSocks((echo.address() as net.AddressInfo).port);
  try {
    const sock = await socksConnect({ host: "127.0.0.1", port: socks.port }, `relay.${ONION}`, 443, { timeoutMs: 3000 });
    const reply = await new Promise<string>((resolve) => {
      sock.once("data", (d) => resolve(String(d)));
      sock.write("hello");
    });
    sock.destroy();
    assert.equal(reply, "hello");
    assert.deepEqual(socks.asked, [{ atyp: 3, host: `relay.${ONION}`, port: 443 }]);
  } finally {
    socks.server.close();
    echo.close();
  }
});

test("Mac アプリの本体：Tor を通すときも、家の中・このパソコンの行き先と http は断る", async () => {
  assert.equal(socksHostAllowed("nostr.build"), true);
  assert.equal(socksHostAllowed(ONION), true);
  assert.equal(socksHostAllowed("localhost"), false);
  assert.equal(socksHostAllowed("router"), false);
  assert.equal(socksHostAllowed("192.168.0.1"), false);
  assert.equal(socksHostAllowed("[::1]"), false);
  assert.equal(socksHostAllowed("printer.local"), false);
  await assert.rejects(pinnedRequest("http://nostr.build/x", { socks: { host: "127.0.0.1", port: 9 } }));
  await assert.rejects(pinnedRequest("https://127.0.0.1/x", { socks: { host: "127.0.0.1", port: 9 } }));
});

test("images・video の道：書いていなければ fetch と同じ（Mac アプリ）、iPhone の動画は止める", () => {
  const mac: GateState = { enabled: true, phase: "connected", routes: { websocket: true, fetch: true } };
  assert.equal(decide("https://img.example/a.png", "images", mac).allow, true);
  assert.equal(decide("https://v.example/a.mp4", "video", mac).allow, true);
  const ios: GateState = { enabled: true, phase: "connected", routes: { websocket: true, fetch: true, images: true, video: false } };
  assert.equal(decide("https://img.example/a.png", "images", ios).allow, true);
  assert.deepEqual(decide("https://v.example/a.mp4", "video", ios), { allow: false, reason: "not-routed" });
  // つながる前は画像も止める
  assert.equal(decide("https://img.example/a.png", "images", ON_STARTING).allow, false);
  // 端末の中のファイル・data: は外への通信ではない
  assert.equal(decide("file:///var/a.png", "images", ON_STARTING).allow, true);
  assert.equal(decide("data:image/png;base64,AAAA", "images", ON_STARTING).allow, true);
});

test("cleanStatus：images・video・activeThisLaunch は書いてあるときだけ読む", () => {
  const s = cleanStatus({ enabled: true, phase: "connected", routes: { websocket: true, fetch: true, images: true, video: false }, activeThisLaunch: true });
  assert.deepEqual(s.routes, { websocket: true, fetch: true, images: true, video: false });
  assert.equal(s.activeThisLaunch, true);
  assert.deepEqual(cleanStatus({ enabled: true, phase: "connected", routes: { websocket: true, fetch: true, images: "yes" } }).routes, { websocket: true, fetch: true });
  // 開き直すまで Tor の道を敷けないとき：つながっていない（閉じたほうに倒す）
  const restart = cleanStatus({ enabled: true, phase: "failed", reason: "restart-required" });
  assert.equal(gateFromStatus(restart).phase, "failed");
});
