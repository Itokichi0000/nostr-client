// 長く使ったときに重くならないかを確かめる（Web 版をテスト用リレーで動かし続け、数字の伸び方を見る）。
//
//   npm run soak                 … 6 分（npm run e2e で作った .e2e-dist を使う。先に一度 npm run e2e を通す）
//   npm run soak -- --minutes=15 … 長さを変える
//   npm run soak -- --plaza      … ホームを「広場」にして動かす（歩き回るアバターと吹き出しが重くならないか）
//
// フォローしている 30 人が投稿し続け、いいね・返信・DM も届き続けるなかで、ホーム・通知・DM・スレッドを行き来する。
// 30 秒ごとに「メモリ（GC のあと）・画面の部品の数・聞き手の数・リレーに開いている購読の数・忙しさ」を記録し、
// 最初の 1 分と最後の 1 分を比べて、増え続けているものがあれば失敗にする
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";
import { finalizeEvent, generateSecretKey, getPublicKey, nip04, nip17, nip44 } from "nostr-tools";
import WebSocket from "ws";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// SOAK_DIST：ほかの場所に作った Web 版で動かす（ソースマップ付きで作って、どこで重いかを見るとき）
const DIST = process.env.SOAK_DIST ? path.resolve(process.env.SOAK_DIST) : path.join(ROOT, ".e2e-dist");
/** --profile=ファイル：最後の 1 分の CPU の使い方を書き出す（Chrome の開発者ツールで開ける .cpuprofile） */
const PROFILE_OUT = process.argv.find((a) => a.startsWith("--profile="))?.slice(10);
/** --idle：画面を操作せず、ホームの先頭で新着を受け続けるだけ（開いたまま置いておくと重くなるかを見る） */
const IDLE = process.argv.includes("--idle");
/** --plaza：ホームを「広場」（アバターと吹き出し）にして動かす */
const PLAZA = process.argv.includes("--plaza");
/** SOAK_RENDERS=1：主な部品の描き直しの回数（countRender）を数えて、最後に出す（直す前の版と比べるとき） */
const RENDERS = !!process.env.SOAK_RENDERS;
/** SOAK_PREFS='{"postFrame":"terminal",…}'：設定を入れて動かす（投稿のデザイン・色のテーマごとの重さを比べるとき） */
const PREFS = process.env.SOAK_PREFS ? JSON.parse(process.env.SOAK_PREFS) : null;
/** E2E_PORT_OFFSET=900 などで、ポートをまとめてずらす（scripts/e2e/run.mjs と同じ。その e2e で作った .e2e-dist をそのまま使う） */
const PORT_OFFSET = Number(process.env.E2E_PORT_OFFSET ?? 0) || 0;
const RELAY_PORT = 7781 + PORT_OFFSET;
const WEB_PORT = 8783 + PORT_OFFSET;
const RELAY = `ws://localhost:${RELAY_PORT}`;
const BASE = `http://localhost:${WEB_PORT}`;
const MINUTES = Number(process.argv.find((a) => a.startsWith("--minutes="))?.slice(10) ?? 6);
const SAMPLE_MS = 30_000;

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

if (!fs.existsSync(path.join(DIST, "index.html"))) {
  console.error(".e2e-dist がありません。先に npm run e2e を一度通してください");
  process.exit(1);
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

async function startRelay() {
  const p = spawn("node", [path.join(ROOT, "scripts/dev-relay.mjs")], { env: { ...process.env, PORT: String(RELAY_PORT) }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      await new Promise((resolve, reject) => {
        const ws = new WebSocket(RELAY);
        ws.on("open", () => (ws.close(), resolve()));
        ws.on("error", reject);
      });
      return p;
    } catch {
      await sleep(100);
    }
  }
  throw new Error("テスト用リレーが立ち上がりません");
}

let socket;
function sendRaw(event) {
  socket.send(JSON.stringify(["EVENT", event]));
}
function publish(u, template) {
  const event = finalizeEvent({ created_at: now(), content: "", tags: [], ...template }, u.sk);
  sendRaw(event);
  return event;
}
function relayStats() {
  return new Promise((resolve) => {
    const on = (d) => {
      const m = JSON.parse(String(d));
      if (m[0] === "STATS") {
        socket.off("message", on);
        resolve(m[1]);
      }
    };
    socket.on("message", on);
    socket.send(JSON.stringify(["STATS"]));
  });
}
const user = (name) => {
  const sk = generateSecretKey();
  return { name, sk, pk: getPublicKey(sk) };
};

async function main() {
  const server = await serve();
  const relay = await startRelay();
  socket = new WebSocket(RELAY);
  await new Promise((r) => socket.on("open", r));

  const me = user("soak-me");
  const people = Array.from({ length: 30 }, (_, i) => user(`soak${i}`));
  for (const p of people) publish(p, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: p.name, about: "長く動かす確認" }) });
  publish(me, { kind: 0, created_at: now() - 3600, content: JSON.stringify({ name: me.name }) });
  publish(me, { kind: 3, created_at: now() - 3600, tags: people.map((p) => ["p", p.pk]) });
  const notes = [];
  for (let i = 0; i < 60; i++) notes.push(publish(people[i % 30], { kind: 1, created_at: now() - 600 - i * 30, content: `はじめの投稿 ${i} https://example.com/a${i}` }));
  const mine = [];
  for (let i = 0; i < 5; i++) mine.push(publish(me, { kind: 1, created_at: now() - 900 - i * 60, content: `自分の投稿 ${i}` }));

  const browser = await chromium.launch({ args: ["--js-flags=--expose-gc"], executablePath: process.env.CHROMIUM_PATH || undefined });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ja-JP" });
  await ctx.exposeFunction("__nip07", async (m, a) => {
    if (m === "getPublicKey") return me.pk;
    if (m === "signEvent") return finalizeEvent(a[0], me.sk);
    if (m === "nip04.encrypt") return nip04.encrypt(me.sk, a[0], a[1]);
    if (m === "nip04.decrypt") return nip04.decrypt(me.sk, a[0], a[1]);
    const ck = nip44.getConversationKey(me.sk, a[0]);
    return m === "nip44.encrypt" ? nip44.encrypt(a[1], ck) : nip44.decrypt(a[1], ck);
  });
  await ctx.addInitScript(([plaza, renders, prefs]) => {
    if (renders) window.__noroshiRenderTally = {};
    if ((plaza || prefs) && !localStorage.getItem("sats-os-nostr.prefs"))
      localStorage.setItem("sats-os-nostr.prefs", JSON.stringify({ state: { ...(plaza ? { lastFeed: "plaza" } : {}), ...(prefs ?? {}) }, version: 1 }));
    if (!localStorage.getItem("noroshi.terms")) localStorage.setItem("noroshi.terms", "1");
    const c = (m) => (...a) => window.__nip07(m, a);
    window.nostr = { getPublicKey: c("getPublicKey"), signEvent: c("signEvent"), nip04: { encrypt: c("nip04.encrypt"), decrypt: c("nip04.decrypt") }, nip44: { encrypt: c("nip44.encrypt"), decrypt: c("nip44.decrypt") } };
    // 長い処理（50ms 以上）の合計を数える
    window.__long = 0;
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__long += e.duration;
      }).observe({ type: "longtask", buffered: true });
    } catch {}
  }, [PLAZA, RENDERS, PREFS]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("HeapProfiler.enable");

  await page.goto(BASE);
  await page.getByText("拡張機能でログイン").click();
  await page.getByText("フォロー", { exact: true }).first().waitFor({ timeout: 20_000 });

  // ─── 届き続けるもの：投稿 1 秒に 1 つ、いいね 1 秒に 6 つ、返信・リポスト・自分への反応・DM ───
  let tick = 0;
  let stopped = false;
  const producer = (async () => {
    while (!stopped) {
      tick += 1;
      const a = people[tick % 30];
      notes.push(publish(a, { kind: 1, content: `投稿 ${tick} ${"ながれてくる本文。".repeat(1 + (tick % 5))}${tick % 7 === 0 ? ` https://example.com/p${tick}` : ""}` }));
      if (notes.length > 400) notes.splice(0, notes.length - 400);
      for (let k = 0; k < 6; k++) {
        const n = notes[notes.length - 1 - Math.floor(Math.random() * Math.min(80, notes.length))];
        publish(people[(tick + k) % 30], { kind: 7, content: "+", tags: [["e", n.id], ["p", n.pubkey]] });
      }
      if (tick % 3 === 0) {
        const n = notes[notes.length - 1 - Math.floor(Math.random() * Math.min(40, notes.length))];
        publish(people[(tick + 11) % 30], { kind: 1, content: `返信 ${tick}`, tags: [["e", n.id, "", "root"], ["p", n.pubkey]] });
      }
      if (tick % 5 === 0) {
        const n = notes[notes.length - 1 - Math.floor(Math.random() * Math.min(40, notes.length))];
        publish(people[(tick + 17) % 30], { kind: 6, content: "", tags: [["e", n.id], ["p", n.pubkey]] });
      }
      if (tick % 4 === 0) publish(people[(tick + 3) % 30], { kind: 7, content: "+", tags: [["e", mine[tick % 5].id], ["p", me.pk]] });
      if (tick % 20 === 0) sendRaw(nip17.wrapEvent(people[tick % 30].sk, { publicKey: me.pk }, `DM ${tick}`));
      await sleep(1000);
    }
  })();

  // ─── 使う人の動き：ホームをスクロール → 通知 → DM → スレッド → ホーム ───
  const tab = (label) => page.getByLabel(label).filter({ visible: true }).first().click({ timeout: 5000 }).catch(() => {});
  let step = 0;
  const user_ = (async () => {
    while (!stopped && !IDLE) {
      step += 1;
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
        } else {
          await tab(/^ホーム/);
          await sleep(800);
          await page.getByText(/^投稿 \d+/).filter({ visible: true }).first().click({ timeout: 3000 }).catch(() => {});
          await sleep(3000);
          // アプリの中の「戻る」（ブラウザの戻るは、履歴の端でアプリの外に出てしまう）
          await page.keyboard.press("Escape").catch(() => {});
        }
      } catch {
        // 押せなかったら次へ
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
  const end = Date.now() + MINUTES * 60_000;
  log(`  ${MINUTES} 分動かします（30 秒ごとに記録${IDLE ? "。操作はせず、ホームの先頭で受け続けるだけ" : ""}）`);
  log("   経過  ヒープMB  部品数  聞き手  購読  忙しさ%  長い処理ms/30秒  応答ms");
  let profiling = false;
  while (Date.now() < end) {
    if (PROFILE_OUT && !profiling && end - Date.now() <= 65_000) {
      profiling = true;
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 1000 });
      await cdp.send("Profiler.start");
    }
    await sleep(SAMPLE_MS);
    if (!page.url().startsWith(BASE)) throw new Error(`アプリの外に出てしまった：${page.url()}`);
    const t0 = Date.now();
    const alive = await Promise.race([page.evaluate(() => 1), sleep(10_000).then(() => null)]);
    const respond = alive === null ? 10_000 : Date.now() - t0;
    await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
    const m = (await cdp.send("Performance.getMetrics")).metrics;
    const long = await page.evaluate(() => window.__long).catch(() => prevLong);
    const stats = await relayStats();
    const wall = Date.now() - prevAt;
    const row = {
      t: Math.round((Date.now() - (end - MINUTES * 60_000)) / 1000),
      heap: metric(m, "JSHeapUsedSize") / 1048576,
      nodes: metric(m, "Nodes"),
      listeners: metric(m, "JSEventListeners"),
      subs: stats.subscriptions,
      busy: (((metric(m, "TaskDuration") - metric(prev, "TaskDuration")) * 1000) / wall) * 100,
      long: long - prevLong,
      respond,
    };
    rows.push(row);
    prev = m;
    prevLong = long;
    prevAt = Date.now();
    log(
      `  ${String(row.t).padStart(4)}s ${row.heap.toFixed(1).padStart(8)} ${String(row.nodes).padStart(7)} ${String(row.listeners).padStart(6)} ${String(row.subs).padStart(5)} ${row.busy.toFixed(0).padStart(7)} ${row.long.toFixed(0).padStart(15)} ${String(respond).padStart(7)}`,
    );
  }
  if (profiling) {
    const { profile } = await cdp.send("Profiler.stop");
    fs.writeFileSync(PROFILE_OUT, JSON.stringify(profile));
    log(`  CPU の使い方を ${PROFILE_OUT} に書き出しました`);
  }
  stopped = true;
  await Promise.race([Promise.all([producer, user_]), sleep(15_000)]);
  // リレーが受け取った REQ の合計（購読の作り直し・送り直しが増えていないかを、直す前と比べる）
  const reqStats = await relayStats();
  const topShapes = Object.entries(reqStats.shapes ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
  log(`\n  リレーが受け取った REQ：${reqStats.reqs}（多い形：${topShapes}）`);
  if (RENDERS) {
    const tally = await page.evaluate(() => window.__noroshiRenderTally ?? {}).catch(() => ({}));
    const top = Object.entries(tally)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
    log(`  描き直しの回数（全体）：${top}`);
  }

  // ─── 判定：最初の 2 回と最後の 2 回を比べる ───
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
  grow("subs", "リレーに開いている購読", 1.5);
  grow("busy", "忙しさ", 1.8, "%");
  if (Math.max(...rows.map((r) => r.respond)) > 2000) problems.push(`応答に ${Math.max(...rows.map((r) => r.respond))}ms かかったことがある（固まりかけている）`);
  if (errors.length > 0) problems.push(`画面でエラー：${errors[0]}`);

  await browser.close();
  socket.close();
  relay.kill();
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
  process.exit(1);
});
