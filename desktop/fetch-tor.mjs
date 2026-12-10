// Mac アプリに入れる Tor（Tor Project の「tor expert bundle」、BSD-3-Clause）を取ってきて、確かめてから desktop/tor/ に置く。
// バイナリは Git に入れない。npm run mac（electron-builder の前）が呼ぶ。
//
//   node fetch-tor.mjs                       … Apple シリコン（darwin-arm64）と Intel（darwin-x64）の両方
//   node fetch-tor.mjs --require-signature   … 署名（gpg）を確かめられなければ止める
//
// 確かめること：
//   1. ファイルの SHA-256 が、ここに書いた値と同じか（必ず。違えば止めて、何も置かない）
//   2. gpg があれば、Tor Browser の開発者の鍵（下の指紋）で署名した sha256sums-signed-build.txt を確かめ、
//      そこにも同じ SHA-256 が書いてあるか
// 版を上げるときは、TOR_VERSION と SHA256 を、https://dist.torproject.org/torbrowser/<版>/sha256sums-signed-build.txt の
// 署名を確かめたうえで書き換える（CLAUDE.md 10-120 章）
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "tor");

/** Tor Browser の版（tor expert bundle はこの版の中にある）。2026-12-10 に確かめた */
const TOR_VERSION = "16.0.4";
const BASE = `https://dist.torproject.org/torbrowser/${TOR_VERSION}`;
/** Tor Browser Developers (signing key) <torbrowser@torproject.org> の主鍵の指紋 */
const SIGNING_KEY = "EF6E286DDA85EA2A4BA7DE684E2C6E8793298290";

const TARGETS = [
  { dir: "darwin-arm64", file: `tor-expert-bundle-macos-aarch64-${TOR_VERSION}.tar.gz`, sha256: "cad68d130daeaa24a10a6dd3c42174f5c20cbc0a91e84a9e0a88422fafebf0c8" },
  { dir: "darwin-x64", file: `tor-expert-bundle-macos-x86_64-${TOR_VERSION}.tar.gz`, sha256: "ef8d2b4e251b4649816caccac4b1006c0b44aa1d61ee7f08f3e10bb7724a6fd0" },
];

/** 取り出すもの（tor の本体・本体が読む libevent・国の表・ライセンス） */
const MEMBERS = ["tor/tor", "tor/libevent-2.1.7.dylib", "data/geoip", "data/geoip6", "docs/tor.txt"];

const requireSig = process.argv.includes("--require-signature");
const log = (...a) => console.log("[tor]", ...a);

function fail(msg) {
  console.error(`[tor] ${msg}`);
  process.exit(1);
}

async function download(url) {
  const res = await fetch(url, { redirect: "error" });
  if (!res.ok) throw new Error(`${url} を取れませんでした（${res.status}）`);
  return Buffer.from(await res.arrayBuffer());
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** 署名した一覧（sha256sums-signed-build.txt）を gpg で確かめる。確かめられたら一覧の中身、gpg がなければ null */
async function signedSums(tmp) {
  if (spawnSync("gpg", ["--version"], { stdio: "ignore" }).status !== 0) return null;
  const sums = await download(`${BASE}/sha256sums-signed-build.txt`);
  const sig = await download(`${BASE}/sha256sums-signed-build.txt.asc`);
  const key = await download(`https://keys.openpgp.org/vks/v1/by-fingerprint/${SIGNING_KEY}`);
  const home = fs.mkdtempSync(path.join(tmp, "gnupg-"));
  fs.chmodSync(home, 0o700);
  fs.writeFileSync(path.join(tmp, "sums.txt"), sums);
  fs.writeFileSync(path.join(tmp, "sums.txt.asc"), sig);
  fs.writeFileSync(path.join(tmp, "key.asc"), key);
  const env = { ...process.env, GNUPGHOME: home };
  if (spawnSync("gpg", ["--batch", "--quiet", "--import", path.join(tmp, "key.asc")], { env, stdio: "ignore" }).status !== 0) throw new Error("署名の鍵を読み込めませんでした");
  const v = spawnSync("gpg", ["--batch", "--status-fd", "1", "--verify", path.join(tmp, "sums.txt.asc"), path.join(tmp, "sums.txt")], { env, encoding: "utf8" });
  // VALIDSIG <副鍵の指紋> … <主鍵の指紋>。主鍵がここに書いた指紋のときだけ信じる
  const valid = (v.stdout ?? "").split("\n").find((l) => l.startsWith("[GNUPG:] VALIDSIG "));
  const primary = valid?.trim().split(/\s+/).pop();
  if (v.status !== 0 || primary !== SIGNING_KEY) throw new Error("sha256sums-signed-build.txt の署名を確かめられませんでした");
  return sums.toString("utf8");
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noroshi-tor-"));
  try {
    const todo = TARGETS.filter((t) => {
      const stamp = path.join(OUT, t.dir, ".version");
      return !(fs.existsSync(path.join(OUT, t.dir, "tor")) && fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8").trim() === `${TOR_VERSION} ${t.sha256}`);
    });
    if (todo.length === 0) return log(`Tor ${TOR_VERSION} はもう置いてあります`);

    let sums = null;
    try {
      sums = await signedSums(tmp);
      if (sums) log("署名した一覧（Tor Browser の開発者の鍵）を確かめました");
      else if (requireSig) fail("gpg がないので、署名を確かめられません（--require-signature）");
      else log("gpg がないので署名は確かめず、ここに書いた SHA-256 だけで確かめます");
    } catch (e) {
      if (requireSig) fail(String(e?.message ?? e));
      log(`署名は確かめられませんでした（${e?.message ?? e}）。ここに書いた SHA-256 で確かめます`);
    }

    for (const t of todo) {
      log(`${t.file} を取ってきます…`);
      const buf = await download(`${BASE}/${t.file}`);
      const got = sha256(buf);
      if (got !== t.sha256) fail(`${t.file} の SHA-256 が合いません（${got}）。置きません`);
      if (sums && !sums.split("\n").some((l) => l.trim() === `${t.sha256}  ${t.file}`)) fail(`${t.file} が署名した一覧の値と合いません`);
      const archive = path.join(tmp, t.file);
      fs.writeFileSync(archive, buf);
      const unpack = fs.mkdtempSync(path.join(tmp, "x-"));
      const r = spawnSync("tar", ["-xzf", archive, "-C", unpack, ...MEMBERS], { stdio: "inherit" });
      if (r.status !== 0) fail(`${t.file} を開けませんでした`);
      const dest = path.join(OUT, t.dir);
      fs.rmSync(dest, { recursive: true, force: true });
      fs.mkdirSync(dest, { recursive: true });
      for (const m of MEMBERS) {
        const name = m === "docs/tor.txt" ? "LICENSE-tor.txt" : path.basename(m);
        fs.copyFileSync(path.join(unpack, m), path.join(dest, name));
        fs.chmodSync(path.join(dest, name), name === "tor" || name.endsWith(".dylib") ? 0o755 : 0o644);
      }
      fs.writeFileSync(path.join(dest, ".version"), `${TOR_VERSION} ${t.sha256}\n`);
      log(`${path.relative(HERE, dest)} に置きました`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => fail(String(e?.message ?? e)));
