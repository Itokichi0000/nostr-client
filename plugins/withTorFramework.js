/* global __dirname */
// iPhone の Tor の本体（iCepa/Tor.framework のリリースの tor.xcframework、tor 0.4.9.17）を、
// expo prebuild のときに取ってきて確かめ、modules/noroshi-tor/ios/vendor/ に置く（Git に入れない。docs/notes/tor-native.md）。
//
// 確かめること：
//   1. ファイルの大きさと SHA-256 が、ここに書いた値と同じか（必ず。違えば prebuild を止めて、何も置かない）
//   2. 開いたあと tor.xcframework/Info.plist があるか
// 開いたあと、各スライスの tor.a を libtor.a に名前を変える（Info.plist も合わせる）。CocoaPods は xcframework の
// 静的ライブラリを -l"<名前から lib と拡張子を取ったもの>" でつなぐので、tor.a のままだと libtor.a を探して見つからない。
// 置いたあとは vendor/.tor-xcframework.stamp に「版 SHA-256」を書き、次からは取ってこない。
//
// 手元に zip があるときは NOROSHI_TOR_XCFRAMEWORK_ZIP=<zip のパス> で、取ってこずにそれを確かめて使う（確かめ方は同じ）。
// 単独でも動く：node plugins/withTorFramework.js（prebuild の前に置いておきたいとき）
//
// 版を上げるときは、TOR_FRAMEWORK_VERSION・ZIP_SHA256・ZIP_BYTES を、iCepa/Tor.framework の Package.swift の
// binaryTarget "tor" の checksum と照らしてから書き換える（Package.swift の checksum は zip の SHA-256）。
// 写した ObjC（modules/noroshi-tor/ios/TorCore）も同じ版にそろえる。
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const TOR_FRAMEWORK_VERSION = "409.17.1";
const ZIP_URL = `https://github.com/iCepa/Tor.framework/releases/download/${TOR_FRAMEWORK_VERSION}/tor.xcframework.zip`;
/** iCepa/Tor.framework 409.17.1 の Package.swift の checksum と同じ（2026-12-10 に確かめた） */
const ZIP_SHA256 = "14e7875f5452cdbfd0fbc4efbaa1b4d16855a7fa94d42580adf4d73adeb241d1";
const ZIP_BYTES = 148778190;

const STAMP_NAME = ".tor-xcframework.stamp";
/** 置いたものの印。名前の付け替えのしかたを変えたら、末尾を変えて置き直させる */
const STAMP = `${TOR_FRAMEWORK_VERSION} ${ZIP_SHA256} libtor-1`;

const log = (...a) => console.log("[tor-ios]", ...a);

function vendorDir(projectRoot) {
  return path.join(projectRoot, "modules", "noroshi-tor", "ios", "vendor");
}

/** もう確かめたものが置いてあるか */
function isReady(vendor) {
  const stamp = path.join(vendor, STAMP_NAME);
  return (
    fs.existsSync(path.join(vendor, "tor.xcframework", "Info.plist")) &&
    fs.existsSync(stamp) &&
    fs.readFileSync(stamp, "utf8").trim() === STAMP
  );
}

async function sha256OfFile(file) {
  const hash = createHash("sha256");
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest("hex");
}

/** 取ってきて file に書く。GitHub のリリースは別のホストへ転送するので、転送は受ける（中身は SHA-256 で確かめる） */
async function download(url, file) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`${url} を取れませんでした（${res.status}）`);
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 0 && declared !== ZIP_BYTES) {
    throw new Error(`tor.xcframework.zip の大きさが合いません（${declared} バイト）`);
  }
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
}

/** 各スライスの tor.a を libtor.a にして、Info.plist の BinaryPath・LibraryPath も書き換える */
function renameLibraries(xcframework) {
  const plistPath = path.join(xcframework, "Info.plist");
  const plist = fs.readFileSync(plistPath, "utf8");
  if (!plist.startsWith("<?xml")) throw new Error("tor.xcframework/Info.plist が思っていた形（XML）ではありません");
  let renamed = 0;
  for (const entry of fs.readdirSync(xcframework, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const from = path.join(xcframework, entry.name, "tor.a");
    if (!fs.existsSync(from)) continue;
    fs.renameSync(from, path.join(xcframework, entry.name, "libtor.a"));
    renamed++;
  }
  const next = plist.split("<string>tor.a</string>").join("<string>libtor.a</string>");
  // スライスごとに BinaryPath と LibraryPath の 2 つ
  const count = next.split("<string>libtor.a</string>").length - 1;
  if (renamed === 0 || count !== renamed * 2 || next.includes(">tor.a<")) {
    throw new Error(`tor.xcframework のライブラリの名前を付け替えられませんでした（スライス ${renamed}・Info.plist ${count}）`);
  }
  fs.writeFileSync(plistPath, next);
}

function unzip(zip, dest) {
  // macOS は ditto（シンボリックリンク・属性をそのまま開く）、ほかは unzip
  const r =
    process.platform === "darwin"
      ? spawnSync("ditto", ["-x", "-k", zip, dest], { stdio: "inherit" })
      : spawnSync("unzip", ["-q", "-o", zip, "-d", dest], { stdio: "inherit" });
  if (r.error) throw new Error(`zip を開く道具がありません（${r.error.message}）`);
  if (r.status !== 0) throw new Error("tor.xcframework.zip を開けませんでした");
}

/** tor.xcframework を確かめてから vendor/ に置く。置けなければ投げる */
async function ensureTorXcframework(projectRoot) {
  const vendor = vendorDir(projectRoot);
  if (isReady(vendor)) {
    log(`tor.xcframework ${TOR_FRAMEWORK_VERSION} はもう置いてあります`);
    return vendor;
  }
  fs.mkdirSync(vendor, { recursive: true });
  // 前に途中で止まったときの作業の場所を片づける
  for (const name of fs.readdirSync(vendor)) {
    if (name.startsWith(".tmp-")) fs.rmSync(path.join(vendor, name), { recursive: true, force: true });
  }
  const tmp = fs.mkdtempSync(path.join(vendor, ".tmp-"));
  try {
    let zip = process.env.NOROSHI_TOR_XCFRAMEWORK_ZIP;
    if (zip) {
      log(`${zip} を使います（取ってきません）`);
    } else {
      zip = path.join(tmp, "tor.xcframework.zip");
      log(`${ZIP_URL} を取ってきます（約 149MB）…`);
      await download(ZIP_URL, zip);
    }
    const size = fs.statSync(zip).size;
    if (size !== ZIP_BYTES) throw new Error(`tor.xcframework.zip の大きさが合いません（${size} バイト）。置きません`);
    const got = await sha256OfFile(zip);
    if (got !== ZIP_SHA256) throw new Error(`tor.xcframework.zip の SHA-256 が合いません（${got}）。置きません`);
    log("SHA-256 を確かめました");

    const unpack = path.join(tmp, "x");
    fs.mkdirSync(unpack);
    unzip(zip, unpack);
    const built = path.join(unpack, "tor.xcframework");
    if (!fs.existsSync(path.join(built, "Info.plist"))) throw new Error("zip の中に tor.xcframework/Info.plist がありません");
    renameLibraries(built);

    const dest = path.join(vendor, "tor.xcframework");
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(built, dest);
    fs.writeFileSync(path.join(vendor, STAMP_NAME), `${STAMP}\n`);
    log(`${path.relative(projectRoot, dest)} に置きました`);
    return vendor;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Expo の config plugin：iOS の prebuild のときに置く。置けなければ prebuild ごと止める（Tor の本体なしでは作れない） */
const withTorFramework = (config) => {
  const { withDangerousMod } = require("expo/config-plugins");
  return withDangerousMod(config, [
    "ios",
    async (c) => {
      try {
        await ensureTorXcframework(c.modRequest.projectRoot);
      } catch (e) {
        throw new Error(`[tor-ios] Tor の本体（tor.xcframework）を用意できませんでした：${e?.message ?? e}`);
      }
      return c;
    },
  ]);
};

module.exports = withTorFramework;
module.exports.ensureTorXcframework = ensureTorXcframework;
module.exports.TOR_FRAMEWORK_VERSION = TOR_FRAMEWORK_VERSION;
module.exports.ZIP_SHA256 = ZIP_SHA256;

if (require.main === module) {
  ensureTorXcframework(path.resolve(__dirname, "..")).catch((e) => {
    console.error(`[tor-ios] ${e?.message ?? e}`);
    process.exit(1);
  });
}
