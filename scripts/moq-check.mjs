// 音声ルームの声（MoQ。src/nostr/audioRooms/moqTransport.web.ts）の部品が、ブラウザで本当に声を通せるかを確かめる（npm run check:moq）。
//
// 作業環境からは Nests の声のサーバー（moq.nostrnests.com）に届かないので、@moq/lite の mock（ページの中でつながる 2 本の WebTransport）で、
// 「話す側（マイクの声を出す）」と「聞く側（受けて鳴らす）」をじかにつなぐ。ほかは Noroshi と同じ部品・同じ使い方：
//  - @moq/publish の Microphone と Broadcast（Chromium の作りものマイク：--use-fake-device-for-media-stream）
//  - @moq/watch の Broadcast → Sync → Audio.Source → Decoder → Emitter（声を鳴らす AudioWorklet は blob: の URL で読む）
//  - 公開している Web 版と同じ CSP（vercel.json）。AudioWorklet のため script-src に blob: が要る（外すと鳴らない）
//    @moq/watch・@moq/publish に同梱された zod は、はじめに new Function("") を試し、止められたら JIT なしで動く（try で受ける）。
//    そのとき CSP の知らせ（script-src eval）が出るが、害はないので、その知らせだけは許す
// 届いた声の大きさ（AnalyserNode の RMS）が、話していると決める大きさ（moqTransport.web.ts の SPEAKING_LEVEL）を超えれば通ったとする。
// 束ね方はブラウザの ES モジュールのまま（node_modules を配り、名前だけの import をその場で書き換える）。
// @moq のライブラリを上げたら、これと npm run e2e -- --only=音声ルーム を通す
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nm = path.join(repo, "node_modules");
const SPEAKING_LEVEL = Number(/const SPEAKING_LEVEL = ([0-9.]+)/.exec(fs.readFileSync(path.join(repo, "src/nostr/audioRooms/moqTransport.web.ts"), "utf8"))?.[1]);
if (!(SPEAKING_LEVEL > 0)) throw new Error("moqTransport.web.ts の SPEAKING_LEVEL が読めません");
const vercel = JSON.parse(fs.readFileSync(path.join(repo, "vercel.json"), "utf8"));
const CSP = vercel.headers.flatMap((h) => h.headers).find((h) => h.key === "Content-Security-Policy").value;
const NO_BLOB = process.argv.includes("--no-blob");

// ── 名前だけの import（"@moq/lite" など）を、その場所から見た node_modules のファイルにする
function pickExport(exp) {
  if (typeof exp === "string") return exp;
  if (Array.isArray(exp)) return exp.map(pickExport).find(Boolean);
  if (exp && typeof exp === "object") for (const c of ["browser", "import", "module", "default"]) if (c in exp) return pickExport(exp[c]);
  return undefined;
}
function resolveBare(spec, fromFile) {
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  const sub = spec.slice(name.length);
  for (let dir = path.dirname(fromFile); dir.startsWith(repo); dir = path.dirname(dir)) {
    const pkgDir = path.join(dir, "node_modules", name);
    if (!fs.existsSync(path.join(pkgDir, "package.json"))) continue;
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
    let target;
    if (pkg.exports) {
      const exp = typeof pkg.exports === "string" || Array.isArray(pkg.exports) || !Object.keys(pkg.exports).some((k) => k.startsWith(".")) ? { ".": pkg.exports } : pkg.exports;
      const key = "." + sub;
      if (exp[key]) target = pickExport(exp[key]);
      else
        for (const [k, v] of Object.entries(exp))
          if (k.endsWith("/*") && key.startsWith(k.slice(0, -1))) target = pickExport(v)?.replace("*", key.slice(k.length - 1));
    }
    if (!target) target = sub ? "." + sub : (pkg.module ?? pkg.main ?? "index.js");
    let file = path.join(pkgDir, target);
    if (!fs.existsSync(file) && fs.existsSync(file + ".js")) file += ".js";
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.js");
    return "/" + path.relative(repo, file).split(path.sep).join("/");
  }
  throw new Error(`見つかりません：${spec}（${fromFile}）`);
}
const BARE = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])([^"'./][^"']*)\2/g;
const rewrite = (src, file) => src.replace(BARE, (_m, pre, q, spec) => `${pre}${q}${resolveBare(spec, file)}${q}`);

const PAGE = `<!doctype html><meta charset="utf-8"><script type="module">
import * as Moq from "@moq/lite";
import { createMockTransportPair } from "/node_modules/@moq/lite/mock.js";
import * as Publish from "@moq/publish";
import * as Watch from "@moq/watch";
window.__csp = [];
document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI + " @" + e.sourceFile + ":" + e.lineNumber));
window.run = async () => {
  const url = new URL("https://moq.example/nests/30312:" + "b".repeat(64) + ":room");
  const { client, server } = createMockTransportPair();
  const [speaker, listener] = await Promise.all([Moq.Connection.connect(url, { transport: client }), Moq.Connection.accept(server, url)]);
  const name = Moq.Path.from("a".repeat(64));
  const mic = new Publish.Source.Microphone({ enabled: true });
  const pub = new Publish.Broadcast({ connection: speaker, enabled: true, name, audio: { source: mic.source, enabled: true } });
  const b = new Watch.Broadcast({ connection: listener, enabled: true, name, reload: false });
  const sync = new Watch.Sync({ jitter: 150 });
  const source = new Watch.Audio.Source(sync, { broadcast: b });
  const decoder = new Watch.Audio.Decoder(source, { enabled: true });
  const emitter = new Watch.Audio.Emitter(decoder, { volume: 1, muted: false });
  window.__level = 0;
  decoder.root.subscribe((node) => {
    if (!node) return;
    window.__node = node.constructor.name;
    const an = node.context.createAnalyser();
    an.fftSize = 512;
    node.connect(an);
    const buf = new Uint8Array(512);
    setInterval(() => {
      an.getByteTimeDomainData(buf);
      let s = 0;
      for (const v of buf) s += ((v - 128) / 128) ** 2;
      window.__level = Math.max(window.__level, Math.sqrt(s / buf.length));
    }, 100);
  });
  window.__keep = { pub, emitter, mic };
};
</script>`;

const server = http.createServer((req, res) => {
  const csp = NO_BLOB ? CSP.replace("script-src 'self' blob:", "script-src 'self'") : CSP;
  const url = decodeURIComponent((req.url ?? "/").split("?")[0]);
  if (url === "/") {
    res.writeHead(200, { "content-type": "text/html", "content-security-policy": csp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") });
    return res.end(PAGE.replace(BARE, (_m, pre, q, spec) => `${pre}${q}${resolveBare(spec, path.join(repo, "index.html"))}${q}`));
  }
  const file = path.join(repo, url);
  if (!file.startsWith(nm) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": "text/javascript", "content-security-policy": csp });
  res.end(file.endsWith(".js") || file.endsWith(".mjs") ? rewrite(fs.readFileSync(file, "utf8"), file) : fs.readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
let failed = false;
try {
  const ctx = await browser.newContext({ permissions: ["microphone"] });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/404/.test(m.text()) && errors.push(m.text()));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof window.run === "function", null, { timeout: 15_000 });
  await page.evaluate(() => window.run());
  const level = await page
    .waitForFunction((min) => (window.__level ?? 0) > min && window.__level, SPEAKING_LEVEL, { timeout: 15_000 })
    .then((h) => h.jsonValue())
    .catch(() => page.evaluate(() => window.__level ?? 0));
  // 同梱の zod の new Function の試し（止められても try で受ける）だけは許す
  const csp = (await page.evaluate(() => window.__csp)).filter((v) => !/^script-src eval @.*\/node_modules\/@moq\/(watch|publish)\//.test(v));
  if (level > SPEAKING_LEVEL && csp.length === 0) {
    console.log(`  ✓ マイクの声を MoQ で送り、受けて鳴らせた（届いた声の大きさ ${level.toFixed(3)}、話していると決める大きさ ${SPEAKING_LEVEL}）`);
    console.log("  ✓ 公開している Web 版と同じ CSP で、止められたものがない（同梱の zod の試しのほか）");
  } else {
    failed = true;
    console.log(`  ✗ 声が届かない（大きさ ${Number(level).toFixed(3)}）。CSP で止められたもの：${csp.join(" / ") || "なし"}`);
    for (const e of errors.slice(0, 5)) console.log(`    ${e}`);
  }
} finally {
  await browser.close();
  server.close();
}
if (failed && !NO_BLOB) process.exit(1);
if (NO_BLOB) console.log(failed ? "  （--no-blob：script-src に blob: がないと鳴らないことを確かめた）" : "  ✗ --no-blob でも鳴った（CSP の blob: は要らないかもしれない）");
