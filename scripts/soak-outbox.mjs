// 公開リレーと同じ動き（アウトボックス：フォローの人それぞれの書き込みリレーへつなぐ）で、長く使ったときに重くならないかを確かめる。
// scripts/soak.mjs はテスト用リレー 1 つだけ（開発モード）なので、公開リレーでだけ起きる重さ
// （たくさんのリレーへの接続・NDK の一時的なリレーの出入り・届かないリレー）を見られなかった。
//
//   npm run soak:outbox                  … 6 分。初回は公開用の設定で Web 版を作る（.soak-outbox-dist）
//   npm run soak:outbox -- --no-build    … 前に作ったもので
//   --minutes=15 / --idle / --profile=ファイル / --follows=150 は soak.mjs と同じ
//
// テスト用リレー：索引とアプリのリレー（7790）、書き込みリレー 10 個（7801〜7810）、だれも待っていないリレー（7899）
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";
import { finalizeEvent, generateSecretKey, getPublicKey, nip04, nip17, nip44 } from "nostr-tools";
import WebSocket from "ws";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** SOAK_DIST：ほかの場所に作った Web 版で動かす（直す前と後を同じ条件で比べるとき） */
const DIST = process.env.SOAK_DIST ? path.resolve(process.env.SOAK_DIST) : path.join(ROOT, ".soak-outbox-dist");
/** E2E_PORT_OFFSET=900 などで、ポートをまとめてずらす（ほかの確認と同時に動かすとき。Web 版も同じずらし方で作る） */
const PORT_OFFSET = Number(process.env.E2E_PORT_OFFSET ?? 0) || 0;
const PROFILE_OUT = process.argv.find((a) => a.startsWith("--profile="))?.slice(10);
const IDLE = process.argv.includes("--idle");
const MINUTES = Number(process.argv.find((a) => a.startsWith("--minutes="))?.slice(10) ?? 6);
const FOLLOWS = Number(process.argv.find((a) => a.startsWith("--follows="))?.slice(10) ?? 150);
const SAMPLE_MS = 30_000;
const WEB_PORT = 8784 + PORT_OFFSET;
const BASE = `http://localhost:${WEB_PORT}`;
const INDEX = `ws://localhost:${7790 + PORT_OFFSET}`;
/** --relays=30：書き込みリレーの数（公開リレーでは、フォローが多いほどつなぐリレーが増える） */
const RELAYS = Number(process.argv.find((a) => a.startsWith("--relays="))?.slice(9) ?? 10);
/** --rate=5：届くものの量を何倍にするか（日本語圏の公開リレーは、反応がとても多い） */
const RATE = Number(process.argv.find((a) => a.startsWith("--rate="))?.slice(7) ?? 1);
const WRITE = Array.from({ length: RELAYS }, (_, i) => `ws://localhost:${7801 + PORT_OFFSET + i}`);
const DEAD = `ws://localhost:${7899 + PORT_OFFSET}`;

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "ignore", "inherit"] });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(" ")} が失敗しました（${code}）`))));
  });
}

async function build() {
  log("公開用の設定で Web 版を作っています（索引リレーだけテスト用に差し替え）…");
  // --maps：CPU の記録を元のファイル名で読めるよう、ソースマップ付きで作る（scripts/profile-top.mjs で読む）
  const maps = process.argv.includes("--maps") ? ["--source-maps"] : [];
  await run("npx", ["expo", "export", "--platform", "web", "--output-dir", DIST, "--clear", ...maps], {
    EXPO_PUBLIC_RELAY_MODE: "public",
    EXPO_PUBLIC_METADATA_RELAYS: INDEX,
    // 公開の設定では家の中・このパソコンのリレーにつながないので、テスト用リレーだけ許す
    EXPO_PUBLIC_ALLOW_LOCAL_RELAYS: "1",
  });
}

function serve() {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ttf": "font/ttf", ".wav": "audio/wav", ".json": "application/json" };
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, BASE).pathname);
    let file = path.join(DIST, pathname);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(WEB_PORT, () => resolve(server)));
}

const procs = [];
async function startRelay(url) {
  const port = new URL(url).port;
  const p = spawn("node", [path.join(ROOT, "scripts/dev-relay.mjs")], { env: { ...process.env, PORT: port }, stdio: "ignore" });
  procs.push(p);
  for (let i = 0; i < 50; i++) {
    try {
      const ws = await new Promise((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.on("open", () => resolve(ws));
        ws.on("error", reject);
      });
      return ws;
    } catch {
      await sleep(100);
    }
  }
  throw new Error(`テスト用リレー ${url} が立ち上がりません`);
}

/** @type {Map<string, WebSocket>} */
const sockets = new Map();
function sendTo(urls, event) {
  for (const u of urls) sockets.get(u)?.send(JSON.stringify(["EVENT", event]));
}
function sign(u, template) {
  return finalizeEvent({ created_at: now(), content: "", tags: [], ...template }, u.sk);
}
function stats(url) {
  const ws = sockets.get(url);
  return new Promise((resolve) => {
    const timer = setTimeout(() => (ws.off("message", on), resolve(null)), 3000);
    const on = (d) => {
      const m = JSON.parse(String(d));
      if (m[0] !== "STATS") return;
      clearTimeout(timer);
      ws.off("message", on);
      resolve(m[1]);
    };
    ws.on("message", on);
    ws.send(JSON.stringify(["STATS"]));
  });
}
async function allStats() {
  const list = await Promise.all([INDEX, ...WRITE].map(stats));
  const sum = (k) => list.reduce((n, s) => n + (s?.[k] ?? 0), 0);
  // 自分（このスクリプト）の接続は 1 つずつ引く
  const shapes = {};
  for (const s of list) for (const [k, v] of Object.entries(s?.shapes ?? {})) shapes[k] = (shapes[k] ?? 0) + v;
  return { connections: sum("connections") - list.length, subscriptions: sum("subscriptions"), reqs: sum("reqs"), shapes };
}

const user = (name) => {
  const sk = generateSecretKey();
  return { name, sk, pk: getPublicKey(sk) };
};

async function main() {
  if (!process.argv.includes("--no-build") || !fs.existsSync(path.join(DIST, "index.html"))) await build();
  const server = await serve();
  for (const url of [INDEX, ...WRITE]) sockets.set(url, await startRelay(url));

  // ─── 人と、その人のリレー一覧（kind 10002） ───
  const me = user("outbox-me");
  me.write = [INDEX, WRITE[0]];
  const people = Array.from({ length: FOLLOWS }, (_, i) => {
    const p = user(`ob${i}`);
    // 書き込みリレー 2 つ。2 割の人は届かないリレーも、3 割の人はアプリのリレー（索引）も書いている
    p.write = [WRITE[i % RELAYS], WRITE[(i * 3 + 1) % RELAYS]];
    if (i % 5 === 0) p.write.push(DEAD);
    if (i % 10 < 3) p.write.push(INDEX);
    p.write = [...new Set(p.write)];
    return p;
  });
  const live = (urls) => urls.filter((u) => u !== DEAD);
  for (const p of [me, ...people]) {
    const meta = [
      sign(p, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: p.name, about: "アウトボックスの確認" }) }),
      sign(p, { kind: 10002, created_at: now() - 3600, tags: p.write.map((r) => ["r", r]) }),
    ];
    // 公開リレーと同じく、フォローの人もそれぞれフォロー一覧（kind 3）を持つ（1 つ 20〜30KB。250 人をフォロー）。
    // NDK はリレー一覧を探すとき kind 3 も一緒に取りに行くので、これがないと公開リレーでの重さが見えない（SOAK_NO_CONTACTS=1 で出さない）
    if (p !== me && !process.env.SOAK_NO_CONTACTS) {
      const tags = Array.from({ length: 250 }, (_, k) => ["p", people[(k * 7 + p.name.length) % FOLLOWS]?.pk ?? me.pk, "wss://relay.example.com", ""]);
      meta.push(sign(p, { kind: 3, created_at: now() - 7200, tags, content: "" }));
    }
    for (const e of meta) sendTo([INDEX, ...live(p.write)], e);
  }
  sendTo([INDEX], sign(me, { kind: 3, created_at: now() - 3600, tags: people.map((p) => ["p", p.pk]) }));
  sendTo([INDEX], sign(me, { kind: 10050, created_at: now() - 3600, tags: [["relay", INDEX]] }));
  const notes = [];
  for (let i = 0; i < FOLLOWS * 2; i++) {
    const a = people[i % FOLLOWS];
    const n = sign(a, { kind: 1, created_at: now() - 600 - i * 5, content: `はじめの投稿 ${i}` });
    notes.push(n);
    sendTo(live(a.write), n);
  }
  const mine = [];
  for (let i = 0; i < 5; i++) {
    const n = sign(me, { kind: 1, created_at: now() - 900 - i * 60, content: `自分の投稿 ${i}` });
    mine.push(n);
    sendTo(me.write, n);
  }

  const browser = await chromium.launch({ args: ["--js-flags=--expose-gc"], executablePath: process.env.CHROMIUM_PATH || undefined });
  // --night：ブラウザの時刻を夜（23 時）にする（空に星がまたたく）。--wide：パソコンの広い画面
  const zoneAt = (hour) => {
    let off = (hour - new Date().getUTCHours() + 24) % 24;
    if (off > 14) off -= 24;
    return off === 0 ? "UTC" : `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}`;
  };
  const wide = process.argv.includes("--wide");
  const ctx = await browser.newContext({
    locale: "ja-JP",
    viewport: wide ? { width: 1400, height: 900 } : { width: 390, height: 844 },
    // --hour=12 のように、ブラウザの時刻を決める（空の朝・昼・夕方・夜）
    ...(process.argv.includes("--night") ? { timezoneId: zoneAt(23) } : {}),
    ...(process.argv.some((a) => a.startsWith("--hour=")) ? { timezoneId: zoneAt(Number(process.argv.find((a) => a.startsWith("--hour=")).slice(7))) } : {}),
  });
  await ctx.exposeFunction("__nip07", async (m, a) => {
    if (m === "getPublicKey") return me.pk;
    if (m === "signEvent") return finalizeEvent(a[0], me.sk);
    if (m === "nip04.encrypt") return nip04.encrypt(me.sk, a[0], a[1]);
    if (m === "nip04.decrypt") return nip04.decrypt(me.sk, a[0], a[1]);
    const ck = nip44.getConversationKey(me.sk, a[0]);
    return m === "nip44.encrypt" ? nip44.encrypt(a[1], ck) : nip44.decrypt(a[1], ck);
  });
  await ctx.addInitScript(
    ([relays, extra]) => {
      // アプリのリレーは索引リレーだけ（公開リレーの yabu.me などの代わり）
      // SOAK_PREFS='{"lastFeed":"foryou"}'：ほかの設定も入れて始める（ホームの「おすすめ」を開いたまま確かめる、など）
      if (!localStorage.getItem("sats-os-nostr.prefs")) localStorage.setItem("sats-os-nostr.prefs", JSON.stringify({ state: { relays, ...(extra ?? {}) }, version: 1 }));
      if (!localStorage.getItem("noroshi.terms")) localStorage.setItem("noroshi.terms", "1");
      const c = (m) => (...a) => window.__nip07(m, a);
      window.nostr = { getPublicKey: c("getPublicKey"), signEvent: c("signEvent"), nip04: { encrypt: c("nip04.encrypt"), decrypt: c("nip04.decrypt") }, nip44: { encrypt: c("nip44.encrypt"), decrypt: c("nip44.decrypt") } };
      // React が立て直した描画のエラー（#520）は、本当の原因が cause に入っている
      window.__causes = [];
      window.addEventListener("error", (e) => {
        const c = e.error?.cause;
        if (c) window.__causes.push(String(c?.stack ?? c).slice(0, 1500));
      });
      window.__long = 0;
      // SOAK_TABS：押してから（click）、次に画面が描かれる（rAF のあとの setTimeout）までの時間
      window.__tapLag = [];
      window.addEventListener(
        "click",
        () => {
          const at = performance.now();
          requestAnimationFrame(() => setTimeout(() => window.__tapLag.push(performance.now() - at), 0));
        },
        true,
      );
      // SOAK_STEPS=1：操作ごとの描き直しの数（countRender）を見る
      window.__noroshiRenderTally = {};
      window.__noroshiRenderKeys = {};
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            window.__long += e.duration;
            // SOAK_TABS：フィードを切り替えたあとの長い処理（始まった時刻と長さ）
            (window.__longList ??= []).push([e.startTime, e.duration]);
            if (window.__longList.length > 2000) window.__longList.splice(0, 1000);
          }
        }).observe({ type: "longtask", buffered: true });
      } catch {}
    },
    [[INDEX], process.env.SOAK_PREFS ? JSON.parse(process.env.SOAK_PREFS) : null],
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(process.env.SOAK_STACK ? String(e.stack ?? e) : String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("HeapProfiler.enable");
  // SOAK_CPU=4：CPU を 4 分の 1 の速さにする（iPhone の Hermes に近い重さで比べるとき）
  if (Number(process.env.SOAK_CPU) > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.SOAK_CPU) });
  // つないでいる WebSocket の数（テスト用リレー以外の公開リレーへのものも含む）
  const sockets_ = new Map();
  cdp.on("Network.webSocketCreated", (e) => sockets_.set(e.requestId, e.url));
  cdp.on("Network.webSocketClosed", (e) => sockets_.delete(e.requestId));
  let opened = 0;
  cdp.on("Network.webSocketCreated", () => (opened += 1));
  // 受け取った WebSocket のメッセージの数（SOAK_TABS：タブを切り替えたあとに、どれだけ受け取り直したか）
  let framesIn = 0;
  /** SOAK_TABS_FRAMES=1：受け取ったメッセージを、種類（EVENT の kind・EOSE など）ごとに数える */
  let frameKinds = new Map();
  cdp.on("Network.webSocketFrameReceived", (e) => {
    framesIn += 1;
    if (!process.env.SOAK_TABS_FRAMES) return;
    let k = "?";
    try {
      const m = JSON.parse(e.response.payloadData);
      k = m[0] === "EVENT" ? `kind ${m[2]?.kind}` : String(m[0]);
    } catch {}
    frameKinds.set(k, (frameKinds.get(k) ?? 0) + 1);
  });
  await cdp.send("Network.enable");

  // --profile-start=ファイル：開いてから 45 秒（SOAK_PROFILE_SECS で変えられる）の CPU の使い方を書き出す
  // （起動直後に固まる重さを見る。--profile は最後の 1 分。2 つは一緒に使わない）
  const PROFILE_START = process.argv.find((a) => a.startsWith("--profile-start="))?.slice(16);
  if (PROFILE_START) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 1000 });
    await cdp.send("Profiler.start");
  }
  await page.goto(BASE);
  await page.getByText("拡張機能でログイン").click();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 30_000 });
  if (PROFILE_START) {
    const secs = Number(process.env.SOAK_PROFILE_SECS) || 45;
    void sleep(secs * 1000).then(async () => {
      const { profile } = await cdp.send("Profiler.stop");
      fs.writeFileSync(PROFILE_START, JSON.stringify(profile));
      log(`  開いてから ${secs} 秒の CPU の使い方を ${PROFILE_START} に書き出しました`);
    });
  }

  // ─── 届き続けるもの ───
  let tick = 0;
  let stopped = false;
  const producer = (async () => {
    while (!stopped) {
      tick += 1;
      for (let k = 0; k < 2 * RATE; k++) {
        const a = people[(tick * 2 * RATE + k) % FOLLOWS];
        const n = sign(a, { kind: 1, content: `投稿 ${tick}-${k} ${"ながれてくる本文。".repeat(1 + (tick % 5))}` });
        notes.push(n);
        sendTo(live(a.write), n);
      }
      if (notes.length > 600 * RATE) notes.splice(0, notes.length - 600 * RATE);
      for (let k = 0; k < 6 * RATE; k++) {
        const n = notes[notes.length - 1 - Math.floor(Math.random() * Math.min(120, notes.length))];
        const r = people[(tick * 7 + k) % FOLLOWS];
        sendTo(live(r.write), sign(r, { kind: 7, content: "+", tags: [["e", n.id], ["p", n.pubkey]] }));
      }
      if (tick % 3 === 0) {
        const n = notes[notes.length - 1 - Math.floor(Math.random() * Math.min(60, notes.length))];
        const r = people[(tick + 11) % FOLLOWS];
        sendTo(live(r.write), sign(r, { kind: 1, content: `返信 ${tick}`, tags: [["e", n.id, "", "root"], ["p", n.pubkey]] }));
      }
      if (tick % 5 === 0) {
        const n = notes[notes.length - 1 - Math.floor(Math.random() * Math.min(60, notes.length))];
        const r = people[(tick + 17) % FOLLOWS];
        sendTo(live(r.write), sign(r, { kind: 6, content: "", tags: [["e", n.id], ["p", n.pubkey]] }));
      }
      if (tick % 4 === 0) {
        const r = people[(tick + 3) % FOLLOWS];
        sendTo([...new Set([...live(r.write), ...me.write])], sign(r, { kind: 7, content: "+", tags: [["e", mine[tick % 5].id], ["p", me.pk]] }));
      }
      if (tick % 20 === 0) sendTo([INDEX], nip17.wrapEvent(people[tick % FOLLOWS].sk, { publicKey: me.pk }, `DM ${tick}`));
      await sleep(1000);
    }
  })();

  const tab = (label) => page.getByLabel(label).filter({ visible: true }).first().click({ timeout: 5000 }).catch(() => {});
  let step = 0;
  /** SOAK_POST：投稿にかかった時間 */
  const posts = [];
  const actorStart = Date.now();
  /**
   * SOAK_TABS=1：ホームのフィードのタブを順に切り替え、押してから 4 秒のあいだの長い処理（合計・いちばん長いもの）、
   * 押してから次の描画までの時間、行（NoteRow）の描き直しを数える（#111 ホームのタブを切り替えると固まる）。
   * SOAK_TABS_LIST='フォロー,おすすめ' で切り替えるタブを決める
   */
  const switches = [];
  const TAB_LIST = (process.env.SOAK_TABS_LIST ?? "フォロー,おすすめ,ハイライト,日本語,広場").split(",");
  const tabSwitcher = async () => {
    await tab(/^ホーム/);
    await sleep(8000);
    let i = 0;
    while (!stopped) {
      const name = TAB_LIST[i % TAB_LIST.length];
      i += 1;
      const target = page.getByRole("tab", { name, exact: true }).filter({ visible: true }).first();
      const before = await page
        .evaluate(() => {
          const t = window.__noroshiRenderTally ?? {};
          return { at: performance.now(), rows: t.NoteRow ?? 0, all: { ...t } };
        })
        .catch(() => null);
      if (!before) break;
      // SOAK_TABS_PROFILE=フォルダ：切り替えごとに、押してからの 4 秒の CPU の使い方を書き出す（scripts/profile-top.mjs で読む）
      const profDir = process.env.SOAK_TABS_PROFILE;
      if (profDir) {
        fs.mkdirSync(profDir, { recursive: true });
        await cdp.send("Profiler.enable");
        await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
        await cdp.send("Profiler.start");
      }
      // SOAK_TABS_TRACE=フォルダ：切り替えごとに、押してからの 4 秒のブラウザの仕事（スクリプト・見た目の計算・描画）を書き出す
      const traceDir = process.env.SOAK_TABS_TRACE;
      const traceChunks = [];
      const onTrace = (e) => traceChunks.push(...e.value);
      if (traceDir) {
        fs.mkdirSync(traceDir, { recursive: true });
        cdp.on("Tracing.dataCollected", onTrace);
        await cdp.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline,v8.execute,blink.user_timing", transferMode: "ReportEvents" });
      }
      const frames0 = framesIn;
      frameKinds = new Map();
      const t0 = Date.now();
      await target.click({ timeout: 10_000, noWaitAfter: true }).catch(() => {});
      const clicked = Date.now() - t0;
      // 押してから、次の描画（rAF）が来るまで
      const t1 = Date.now();
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))).catch(() => {});
      const paint = Date.now() - t1 + clicked;
      // 押したあとの 4 秒、0.25 秒ごとに応答を見る（いちばん遅れた応答）
      let worst = 0;
      const until = Date.now() + 4000;
      while (Date.now() < until) {
        const s = Date.now();
        await page.evaluate(() => 1).catch(() => {});
        worst = Math.max(worst, Date.now() - s);
        await sleep(250);
      }
      const after = await page
        .evaluate((at) => {
          const longs = (window.__longList ?? []).filter(([s]) => s >= at);
          const t = window.__noroshiRenderTally ?? {};
          return { tap: window.__tapLag.at(-1) ?? null, rows: t.NoteRow ?? 0, sum: longs.reduce((n, [, d]) => n + d, 0), max: longs.reduce((n, [, d]) => Math.max(n, d), 0), n: longs.length, all: { ...t }, dom: document.getElementsByTagName("*").length };
        }, before.at)
        .catch(() => null);
      if (traceDir) {
        await new Promise((resolve) => {
          cdp.once("Tracing.tracingComplete", resolve);
          void cdp.send("Tracing.end");
        });
        cdp.off("Tracing.dataCollected", onTrace);
        fs.writeFileSync(path.join(traceDir, `${String(i).padStart(2, "0")}-${name}.json`), JSON.stringify(traceChunks));
      }
      if (profDir) {
        const { profile } = await cdp.send("Profiler.stop");
        fs.writeFileSync(path.join(profDir, `${String(i).padStart(2, "0")}-${name}.cpuprofile`), JSON.stringify(profile));
      }
      if (!after) break;
      const renders = Object.entries(after.all)
        .map(([k, v]) => [k, v - (before.all[k] ?? 0)])
        .filter(([, v]) => v > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ");
      const row = { name, paint: after.tap ?? paint, worst, sum: after.sum, max: after.max, n: after.n, rows: after.rows - before.rows, renders, frames: framesIn - frames0 };
      switches.push(row);
      log(`    [タブ] ${name.padEnd(6)} 描画まで ${String(Math.round(row.paint)).padStart(5)}ms · 応答の遅れ最大 ${String(worst).padStart(5)}ms · 長い処理 ${row.n} 回 合計 ${row.sum.toFixed(0)}ms 最長 ${row.max.toFixed(0)}ms · 行の描き直し ${row.rows}（${renders}）· 受け取り ${row.frames} · 部品 ${after.dom}`);
      if (process.env.SOAK_TABS_FRAMES) log(`        受け取ったもの：${[...frameKinds].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, v]) => `${k}=${v}`).join(" ")}`);
      if (process.env.SOAK_SHOTS) await page.screenshot({ path: path.join(process.env.SOAK_SHOTS, `tab-${String(i).padStart(2, "0")}-${name}.png`) }).catch(() => {});
      await sleep(1000);
    }
  };
  const actor = (async () => {
    if (process.env.SOAK_TABS) return tabSwitcher();
    while (!stopped && !IDLE) {
      step += 1;
      // SOAK_STEPS=1：どの操作で行がまとめて描き直されたか（行の描き直しが 150 を超えた操作を書き出す）
      const snap = async () =>
        page
          .evaluate(() => {
            const ids = window.__noroshiRenderKeys?.NoteRow;
            const distinct = ids?.size ?? 0;
            if (ids) ids.clear();
            return { rows: window.__noroshiRenderTally?.NoteRow ?? 0, distinct, dom: document.getElementsByTagName("*").length, url: location.pathname };
          })
          .catch(() => null);
      const before = process.env.SOAK_STEPS ? await snap() : null;
      const stepAt = Date.now();
      try {
        if (step % 4 === 1) {
          await tab(/^ホーム/);
          for (let i = 0; i < 8; i++) {
            await page.mouse.wheel(0, 700);
            await sleep(250);
          }
          for (let i = 0; i < 8; i++) {
            await page.mouse.wheel(0, -900);
            await sleep(150);
          }
        } else if (step % 4 === 2) {
          await tab(/^通知/);
          await sleep(3000);
        } else if (step % 4 === 3) {
          await tab(/^DM/);
          await sleep(3000);
        } else if (process.env.SOAK_POST) {
          // SOAK_POST=1：投稿画面から投稿して、押してからリレーに届くまでの時間を計る（終わりに一覧を出す）
          await tab(/^ホーム/);
          await sleep(500);
          const text = `計る投稿 ${step}`;
          await page.getByLabel("投稿する（のろしを上げる）").filter({ visible: true }).first().click({ timeout: 5000 });
          await page.getByLabel("投稿の本文").fill(text, { timeout: 5000 });
          const before = await page.evaluate(() => (globalThis.__noroshiPublishes?.() ?? []).length);
          const pressed = Date.now();
          await page.getByRole("button", { name: "のろしを上げる", exact: true }).filter({ visible: true }).last().click({ timeout: 5000 });
          // 押してから、自分の投稿がタイムラインに出るまで・投稿画面が閉じるまで
          let shown = null;
          let closed = null;
          for (let i = 0; i < 300 && (shown === null || closed === null); i++) {
            if (shown === null && (await page.getByText(text, { exact: true }).filter({ visible: true }).count()) > 0) shown = Date.now() - pressed;
            if (closed === null && (await page.getByLabel("投稿の本文").count()) === 0) closed = Date.now() - pressed;
            await sleep(100);
          }
          const pubs = await page.evaluate(() => globalThis.__noroshiPublishes?.() ?? []);
          const comp = await page.evaluate(() => (globalThis.__noroshiComposeTimes?.() ?? []).at(-1) ?? null);
          posts.push({ shown, closed, timing: pubs.length > before ? pubs.at(-1) : null, comp });
        } else if (process.env.SOAK_NO_THREAD) {
          // SOAK_NO_THREAD=1：投稿を開かない（前の版と比べるとき。前の版は本文を押しても投稿が開かず、同じ動きにならない）
          await tab(/^ホーム/);
          await sleep(3800);
        } else {
          const part = async (label, a) => {
            const b = await snap();
            if (a && b && b.rows - a.rows > 50) log(`      ${label}：行の描き直し ${b.rows - a.rows}（違う行 ${b.distinct}）・部品 ${a.dom} → ${b.dom}（${b.url}）`);
            return b;
          };
          let at = before;
          await tab(/^ホーム/);
          await sleep(800);
          if (before) at = await part("ホームに戻る", at);
          await page.getByText(/^投稿 \d+/).filter({ visible: true }).first().click({ timeout: 3000 }).catch(() => {});
          await sleep(3000);
          if (before) at = await part("投稿を開く", at);
          await page.keyboard.press("Escape").catch(() => {});
          if (before) {
            await sleep(1500);
            await part("投稿から戻る", at);
          }
        }
      } catch {
        // 押せなかったら次へ
      }
      if (before) {
        const after = await snap();
        const kind = ["", "ホームをスクロール", "通知", "DM", process.env.SOAK_POST ? "投稿" : process.env.SOAK_NO_THREAD ? "ホーム" : "投稿を開いて戻る"][((step - 1) % 4) + 1];
        if (after && after.rows - before.rows > 150)
          log(`  [${Math.round((stepAt - actorStart) / 1000)}s] ${kind}：行の描き直し ${after.rows - before.rows}・部品 ${before.dom} → ${after.dom}（${before.url} → ${after.url}）・${Date.now() - stepAt}ms`);
      }
      await sleep(1500);
    }
  })();

  // ─── 記録 ───
  const rows = [];
  const metric = (ms, n) => ms.find((x) => x.name === n)?.value ?? 0;
  let prev = (await cdp.send("Performance.getMetrics")).metrics;
  let prevLong = 0;
  let prevAt = Date.now();
  let prevReqs = (await allStats()).reqs;
  let prevOpened = opened;
  const start = Date.now();
  const end = start + MINUTES * 60_000;
  log(`  フォロー ${FOLLOWS} 人・書き込みリレー ${WRITE.length} 個で ${MINUTES} 分動かします${IDLE ? "（操作なし）" : ""}`);
  log("   経過  ヒープMB  部品数  聞き手  WS数  新WS/30秒  購読  REQ/30秒  忙しさ%  長い処理ms  応答ms");
  let profiling = false;
  while (Date.now() < end) {
    if (PROFILE_OUT && !profiling && end - Date.now() <= 65_000) {
      profiling = true;
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 1000 });
      await cdp.send("Profiler.start");
    }
    await sleep(SAMPLE_MS);
    const t0 = Date.now();
    const alive = await Promise.race([page.evaluate(() => 1), sleep(10_000).then(() => null)]);
    const respond = alive === null ? 10_000 : Date.now() - t0;
    await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
    const m = (await cdp.send("Performance.getMetrics")).metrics;
    const long = await page.evaluate(() => window.__long).catch(() => prevLong);
    const st = await allStats();
    const wall = Date.now() - prevAt;
    const row = {
      t: Math.round((Date.now() - start) / 1000),
      heap: metric(m, "JSHeapUsedSize") / 1048576,
      nodes: metric(m, "Nodes"),
      listeners: metric(m, "JSEventListeners"),
      ws: sockets_.size,
      newWs: opened - prevOpened,
      subs: st.subscriptions,
      reqs: st.reqs - prevReqs,
      busy: (((metric(m, "TaskDuration") - metric(prev, "TaskDuration")) * 1000) / wall) * 100,
      long: long - prevLong,
      respond,
    };
    rows.push(row);
    if (process.env.SOAK_SHOTS) await page.screenshot({ path: path.join(process.env.SOAK_SHOTS, `${row.t}.png`) }).catch(() => {});
    if (process.env.SOAK_SHOTS) log(`        ${page.url()}`);
    if (process.env.SOAK_SHOTS)
      log(
        await page.evaluate(() => {
          // 部品の多いところを、枝分かれまでたどって出す
          const count = (el) => el.getElementsByTagName("*").length;
          const out = [];
          const walk = (el, depth) => {
            const kids = [...el.children].map((c) => [c, count(c)]).filter(([, n]) => n > 300).sort((a, b) => b[1] - a[1]);
            if (depth > 40 || kids.length === 0) {
              const all = [...el.children].map((c) => count(c) + 1);
              out.push(`${"  ".repeat(Math.min(depth, 8))}末端 ${el.tagName} children=${el.children.length} 部品=${all.reduce((x, y) => x + y, 0)} 大きいもの=${all.sort((x, y) => y - x).slice(0, 5).join(",")}`);
              // 一覧をスクロールしている箱の大きさ（中身の高さと同じなら、画面に見えない行まで全部描いている）
              let box = el;
              while (box && box !== document.body) {
                const st = getComputedStyle(box);
                if (/(auto|scroll)/.test(st.overflowY)) break;
                box = box.parentElement;
              }
              if (box) out.push(`      スクロールの箱 client=${box.clientHeight} scroll=${box.scrollHeight} top=${box.scrollTop} 行の箱の高さ=${el.getBoundingClientRect().height.toFixed(0)} 見えている=${getComputedStyle(el).visibility}`);
              const kids = [...el.children].slice(0, 3).map((c) => `${c.style.position || getComputedStyle(c).position}:${c.style.top}`);
              out.push(`      行の置き方 ${kids.join(" ")}`);
              return;
            }
            if (kids.length === 1) return walk(kids[0][0], depth + 1);
            for (const [c, n] of kids.slice(0, 6)) {
              out.push(`${"  ".repeat(Math.min(depth, 8))}${n} ${c.tagName} ${(c.getAttribute("aria-label") ?? c.getAttribute("data-testid") ?? c.className ?? "").toString().slice(0, 50)} children=${c.children.length} hidden=${getComputedStyle(c).display === "none" || c.getAttribute("aria-hidden") === "true"}`);
              if (out.length < 30) walk(c, depth + 1);
            }
          };
          walk(document.body, 0);
          return out.join("\n");
        }),
      );
    prev = m;
    prevLong = long;
    prevAt = Date.now();
    prevReqs = st.reqs;
    prevOpened = opened;
    log(
      `  ${String(row.t).padStart(4)}s ${row.heap.toFixed(1).padStart(8)} ${String(row.nodes).padStart(7)} ${String(row.listeners).padStart(6)} ${String(row.ws).padStart(5)} ${String(row.newWs).padStart(9)} ${String(row.subs).padStart(5)} ${String(row.reqs).padStart(8)} ${row.busy.toFixed(0).padStart(7)} ${row.long.toFixed(0).padStart(10)} ${String(respond).padStart(7)}`,
    );
  }
  // アプリの中の「重さの記録」（最後の 1 分）
  const report = await page.evaluate(() => globalThis.__noroshiDiagnostics?.() ?? "").catch(() => "");
  if (report) log(`\n  重さの記録（最後のほう）\n${report.split("\n").slice(-14).join("\n")}`);
  // 画面が 1 秒以上止まった 10 秒の記録（何が起きていたか）
  const lines = await page.evaluate(() => globalThis.__noroshiSamples?.() ?? []).catch(() => []);
  const stalls = lines.filter((l) => Number(l.match(/止まった (\d+)ms/)?.[1] ?? 0) >= 1000);
  if (stalls.length > 0) log(`\n  止まったときの記録（${stalls.length} 回）\n${stalls.slice(0, 6).join("\n")}`);
  if (process.env.SOAK_FIRST) log(`\n  はじめの記録\n${lines.slice(0, Number(process.env.SOAK_FIRST)).join("\n")}`);
  // どの読み込みが REQ を出しているか（多いものから）
  const shapes = Object.entries((await allStats()).shapes).sort((a, b) => b[1] - a[1]);
  log("\n  REQ の形（多いものから）");
  for (const [k, v] of shapes.slice(0, 12)) log(`  ${String(v).padStart(6)}  ${k}`);
  // --trace=ファイル：最後の 15 秒のブラウザの仕事の内訳（見た目の計算・描画・スクリプト）を書き出す
  const TRACE_OUT = process.argv.find((a) => a.startsWith("--trace="))?.slice(8);
  if (TRACE_OUT) {
    const chunks = [];
    cdp.on("Tracing.dataCollected", (e) => chunks.push(...e.value));
    await cdp.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline,v8.execute", transferMode: "ReportEvents" });
    await sleep(15_000);
    await new Promise((resolve) => {
      cdp.once("Tracing.tracingComplete", resolve);
      cdp.send("Tracing.end");
    });
    fs.writeFileSync(TRACE_OUT, JSON.stringify(chunks));
    log(`  ブラウザの仕事の内訳を ${TRACE_OUT} に書き出しました`);
  }
  if (profiling) {
    const { profile } = await cdp.send("Profiler.stop");
    fs.writeFileSync(PROFILE_OUT, JSON.stringify(profile));
    log(`  CPU の使い方を ${PROFILE_OUT} に書き出しました`);
  }
  stopped = true;
  await Promise.race([Promise.all([producer, actor]), sleep(15_000)]);
  if (posts.length > 0) {
    log("\n  投稿（押してから）：タイムラインに出る · 画面が閉じる ｜ アプリの中：署名まで · 閉じはじめるまで");
    for (const p of posts) log(`    ${p.shown ?? "-"}ms · ${p.closed ?? "-"}ms ｜ ${p.comp?.signedMs ?? "-"}ms · ${p.comp?.leaveMs ?? "-"}ms`);
    // 上げた投稿（送信の取り消しを待ったあと）：署名・送り先を決める・最初に届く・全部の返事
    const sent = await page.evaluate(() => globalThis.__noroshiPublishes?.() ?? []).catch(() => []);
    log("  上げたとき：署名 · 送り先を決める · 最初に届く · 全部の返事");
    for (const t of sent.filter((x) => x.kind === 1)) log(`    ${t.signMs ?? "-"}ms · ${t.setMs}ms · ${t.firstMs ?? "-"}ms · ${t.allMs ?? "-"}ms（${t.ok}/${t.targets}${t.error ? ` ${t.error}` : ""}）`);
  }

  if (switches.length > 0) {
    log("\n  タブの切り替え（押してからの 4 秒）：タブごとの平均");
    const by = new Map();
    for (const r of switches) (by.get(r.name) ?? by.set(r.name, []).get(r.name)).push(r);
    const mean = (xs, k) => xs.reduce((s, r) => s + r[k], 0) / xs.length;
    for (const [name, xs] of by)
      log(`    ${name.padEnd(6)} ${xs.length} 回 · 描画まで ${mean(xs, "paint").toFixed(0)}ms · 応答の遅れ最大 ${mean(xs, "worst").toFixed(0)}ms · 長い処理 合計 ${mean(xs, "sum").toFixed(0)}ms 最長 ${mean(xs, "max").toFixed(0)}ms · 行 ${mean(xs, "rows").toFixed(0)} · 受け取り ${mean(xs, "frames").toFixed(0)}`);
    log(`    全体 ${switches.length} 回 · 描画まで ${mean(switches, "paint").toFixed(0)}ms · 応答の遅れ最大 ${Math.max(...switches.map((r) => r.worst))}ms · 長い処理 合計 ${mean(switches, "sum").toFixed(0)}ms 最長 ${mean(switches, "max").toFixed(0)}ms · 受け取り ${mean(switches, "frames").toFixed(0)}`);
  }

  const avg = (xs, k) => xs.reduce((s, r) => s + r[k], 0) / xs.length;
  const head = rows.slice(0, 2);
  const tail = rows.slice(-2);
  const problems = [];
  const grow = (k, label, limit, unit = "") => {
    const a = avg(head, k);
    const b = avg(tail, k);
    log(`  ${label}: ${a.toFixed(1)}${unit} → ${b.toFixed(1)}${unit}`);
    if (b > a * limit && b - a > 1) problems.push(`${label}が増え続けている（${a.toFixed(1)}${unit} → ${b.toFixed(1)}${unit}）`);
  };
  log("");
  grow("heap", "メモリ", 1.5, "MB");
  grow("nodes", "画面の部品の数", 1.5);
  grow("listeners", "聞き手の数", 1.5);
  grow("ws", "WebSocket の数", 1.5);
  grow("subs", "リレーに開いている購読", 1.5);
  grow("reqs", "30 秒ごとの REQ", 2);
  grow("busy", "忙しさ", 1.8, "%");
  if (avg(tail, "busy") > 60) problems.push(`いつも忙しい（${avg(tail, "busy").toFixed(0)}%）`);
  if (Math.max(...rows.map((r) => r.respond)) > 2000) problems.push(`応答に ${Math.max(...rows.map((r) => r.respond))}ms かかったことがある`);
  if (errors.length > 0) {
    problems.push(`画面でエラー：${errors[0]}`);
    const causes = await page.evaluate(() => window.__causes).catch(() => []);
    if (causes.length > 0) log(`\n  エラーの原因：\n${causes[0]}`);
  }

  await browser.close();
  for (const ws of sockets.values()) ws.close();
  for (const p of procs) p.kill();
  server.close();
  if (problems.length === 0) {
    log("\n増え続けているものはありませんでした");
    process.exit(0);
  }
  log(`\n${problems.map((p) => `  ✗ ${p}`).join("\n")}`);
  process.exit(1);
}

main().catch((e) => {
  console.error(e);
  for (const p of procs) p.kill();
  process.exit(1);
});
