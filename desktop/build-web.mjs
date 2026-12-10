// Mac 版に入れる Web 版を作る（desktop/app）。公開中の Web 版と同じものを、ここに書き出す
//   node build-web.mjs
// 自動の確認では、テスト用リレーにだけつなぐ設定で別の場所に作る（scripts/e2e/desktop.mjs）
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const OUT = path.resolve(process.env.NOROSHI_APP_DIR || path.join(HERE, "app"));

// どのコードから作ったかを、アプリの 設定 → アプリの情報 の「build」に出す（更新できたかを見分けるため）
const git = (...args) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" }).stdout?.trim() || "";
const sha = git("rev-parse", "--short", "HEAD") || "?";
const dirty = git("status", "--porcelain", "--", "src", "app.json") ? "+手元の変更" : "";
const buildId = `${sha}${dirty} · ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
console.log(`build ${buildId}（${git("rev-parse", "--abbrev-ref", "HEAD")}）`);
// .env（開発用のリレー・家の中のリレーにつなぐ設定など）は読まない。読むと、開発の設定のまま Mac アプリに入ってしまう。
// 自動の確認（scripts/e2e/desktop.mjs）は、要る設定を環境変数で渡す
const r = spawnSync("npx", ["expo", "export", "--platform", "web", "--output-dir", OUT, "--clear"], {
  cwd: ROOT,
  stdio: "inherit",
  env: { ...process.env, EXPO_NO_DOTENV: "1", EXPO_PUBLIC_BUILD_ID: buildId },
});
if (r.status !== 0) process.exit(r.status ?? 1);
fs.mkdirSync(path.join(OUT, "icons"), { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "assets/icon"))) {
  if (f.endsWith(".png")) fs.copyFileSync(path.join(ROOT, "assets/icon", f), path.join(OUT, "icons", f));
}
// 公開中の Web 版と同じ CSP を、Mac 版も使う（vercel.json がもと。main.js が読む）
const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
const csp = vercel.headers
  .filter((h) => h.source === "/(.*)")
  .flatMap((h) => h.headers)
  .find((h) => h.key.toLowerCase() === "content-security-policy")?.value;
if (!csp) throw new Error("vercel.json に CSP が見つかりません");
// Mac アプリだけ：Tor をオンにしたときの .onion のリレー（ws://。Tor が中身を暗号化する）。
// つなぐかどうかは画面の関所（src/nostr/tor/guard.ts）が決め、Tor がオフのときは .onion につながない
const desktopCsp = csp.replace(/connect-src ([^;]*)/, (_m, list) => `connect-src ${list} ws://*.onion:*`);
if (desktopCsp === csp) throw new Error("CSP に connect-src が見つかりません");
fs.writeFileSync(path.join(OUT, "csp.txt"), desktopCsp);
console.log(`Mac 版に入れる Web 版を ${path.relative(ROOT, OUT)} に作りました`);
