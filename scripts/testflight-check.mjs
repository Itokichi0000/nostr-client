// TestFlight に送る前の点検（npm run testflight:check。npm run testflight もはじめにこれを通す）。
// App Store Connect に送ってから弾かれると、ビルドの 15〜20 分がむだになるので、手元でわかるものはここで見る。
//
//   node scripts/testflight-check.mjs          点検する（ios/ を作り直して、Info.plist などを確かめる。30 秒ほど。ios/ は作りもので Git に入れていない）
//   node scripts/testflight-check.mjs --quick  iOS のプロジェクトを作らずに見る
//
// 「×」が 1 つでもあれば 1 で終わる（npm run testflight はビルドを始めない）。「！」は知らせるだけ。
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const quick = process.argv.includes("--quick");

let errors = 0;
const ok = (msg) => console.log(`  ○ ${msg}`);
const ng = (msg, fix) => {
  errors += 1;
  console.log(`  × ${msg}${fix ? `\n      → ${fix}` : ""}`);
};
const warn = (msg, fix) => console.log(`  ！ ${msg}${fix ? `\n      → ${fix}` : ""}`);
const heading = (t) => console.log(`\n■ ${t}`);
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8"));

const eas = readJson("eas.json");
const productionEnv = eas.build?.production?.env ?? {};

// ─── アプリの設定 ─────────────────────────────────────────

heading("アプリの設定（app.json・app.config.js）");
let config;
try {
  const out = execFileSync("npx", ["expo", "config", "--type", "public", "--json"], {
    cwd: ROOT,
    env: { ...process.env, ...productionEnv },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  config = JSON.parse(out);
} catch (e) {
  ng("設定を読めませんでした", String(e.stderr || e.message).trim().split("\n").slice(-3).join(" / "));
}
if (config) {
  const id = config.ios?.bundleIdentifier ?? "";
  if (!id || /^com\.example\./.test(id)) ng(`Bundle ID が仮のまま（${id || "なし"}）`, "app.json の ios.bundleIdentifier を自分のものにする");
  else ok(`Bundle ID：${id}`);
  if (process.env.IOS_BUNDLE_ID) warn(`環境変数 IOS_BUNDLE_ID（${process.env.IOS_BUNDLE_ID}）が app.json の Bundle ID を上書きしています`, "EAS Build では使われません。手元の点検と食い違わないよう、外してから確かめる");
  if (/^\d+\.\d+\.\d+$/.test(config.version ?? "")) ok(`版：${config.version}（ビルド番号は EAS が 1 つずつ増やす）`);
  else ng(`版（version）の形が違います：${config.version}`, "app.json の version を 1.0.0 のような形にする");
  if (config.extra?.eas?.projectId) ok("EAS のプロジェクトにつながっている");
  else ng("EAS のプロジェクト ID がない", "npx eas-cli@latest init");
  // ios.config は公開の設定（expo config --type public）には出てこないので、app.json から読む
  if (readJson("app.json").expo?.ios?.config?.usesNonExemptEncryption === true) ok("暗号化の申告：OS の外の標準の暗号を使う（ITSAppUsesNonExemptEncryption = YES。フランスは配信しない）");
  else warn("暗号化の申告（ios.config.usesNonExemptEncryption）が true でない", "Tor の OpenSSL・DM の暗号など OS の外の暗号を使っているので true にする（docs/app-store.md の 4）");
  if (config.ios?.supportsTablet) warn("iPad にも対応する設定です", "iPad のスクリーンショットも求められる");
}

// ─── アイコン ─────────────────────────────────────────────

heading("アイコン");
{
  const file = path.join(ROOT, config?.ios?.icon ?? config?.icon ?? "assets/icon.png");
  const buf = fs.existsSync(file) ? fs.readFileSync(file) : null;
  if (!buf || buf.toString("ascii", 12, 16) !== "IHDR") ng(`アイコンの PNG を読めません：${path.relative(ROOT, file)}`);
  else {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    const colorType = buf[25];
    // 4・6 は透明（アルファ）あり。App Store のアイコンは透明を使えない
    if (w !== 1024 || h !== 1024) ng(`アイコンの大きさが ${w}×${h}`, "1024×1024 にする");
    else if (colorType === 4 || colorType === 6) ng("アイコンに透明（アルファ）がある", "透明のない PNG にする（App Store Connect が受け付けない）");
    else ok(`${path.relative(ROOT, file)}：1024×1024・透明なし`);
  }
}

// ─── EAS の設定 ───────────────────────────────────────────

heading("EAS に送るファイル（.easignore）");
{
  // 先頭に / のない「名前/」は、どの階層の同じ名前のフォルダも外す。アプリのコード（src/）のフォルダを外していないかを見る
  // （2026-11-19、desktop/ が src/components/modes/desktop/ まで外して、ビルドが止まった）
  const patterns = fs
    .readFileSync(path.join(ROOT, ".easignore"), "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("/") && l.endsWith("/") && !l.slice(0, -1).includes("/"))
    .map((l) => l.slice(0, -1));
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const p = path.join(dir, e.name);
      if (patterns.includes(e.name)) hits.push(path.relative(ROOT, p));
      walk(p);
    }
  };
  walk(path.join(ROOT, "src"));
  if (hits.length) ng(`アプリのコードのフォルダが EAS に送られません：${hits.join("、")}`, ".easignore の同じ名前の行を、先頭に / を付けて（/desktop/ のように）根元のフォルダだけにする");
  else ok("アプリのコード（src/）はすべて送られる");
}

heading("EAS の設定（eas.json）");
if (!eas.build?.production) ng("eas.json に production がない");
else {
  if (productionEnv.EXPO_PUBLIC_RELAY_MODE === "dev") ng("production が開発リレーにつなぐ設定です", "eas.json の production.env.EXPO_PUBLIC_RELAY_MODE を public にする");
  else ok("本番は公開リレーにつなぐ");
  if (eas.build.production.autoIncrement) ok("ビルド番号を自動で増やす");
  else warn("ビルド番号を自動で増やさない設定です", "同じ番号は 2 回送れない。autoIncrement: true にする");
  if (eas.build.production.developmentClient) ng("production が開発ビルド（developmentClient）になっている");
  // ビルドし直さずに届ける更新（npm run update）は、channel と runtimeVersion が合うビルドにだけ届く
  if (eas.build.production.channel === "production") ok("更新（EAS Update）の channel：production");
  else warn("production に channel がない", "このビルドには npm run update の更新が届かない。eas.json の production に \"channel\": \"production\" を足す");
  if (config && (config.runtimeVersion?.policy !== "fingerprint" || !config.updates?.url))
    warn("app.json の runtimeVersion（fingerprint）・updates.url がない", "npm run update の更新が届かない");
}
if (!eas.submit?.production) warn("eas.json に submit.production がない", "eas submit のときに毎回聞かれる");
// 新しい eas-cli は、空の値の env を eas.json の誤りとして断る（ビルドも、push で動く workflow も止まる）
for (const [k, v] of Object.entries(productionEnv)) if (v === "") ng(`eas.json の production.env.${k} が空です`, "使わない値は書かない（EAS では .env を読まないので、書かなければ空と同じ）");

// ─── push で自動で届ける（EAS Workflows） ────────────────────

heading("push で自動で届ける（.eas/workflows/testflight.yml）");
if (!fs.existsSync(path.join(ROOT, ".eas/workflows/testflight.yml"))) warn(".eas/workflows/testflight.yml がない", "main に入ったら TestFlight に届ける仕組みが動かない");
else if (/^\d+$/.test(String(eas.submit?.production?.ios?.ascAppId ?? ""))) ok(`App Store Connect のアプリ：${eas.submit.production.ios.ascAppId}`);
else
  warn(
    "eas.json の submit.production.ios.ascAppId がない",
    "push で動く TestFlight への送信は、聞き返せないのでこれが要る。App Store Connect → Noroshi → App 情報 の「Apple ID」（数字）を書く（docs/development.md の 3 章）",
  );

// ─── 手元とサーバーで中身の型が同じか ─────────────────────────

// EAS Build は、手元（.env を読む）で計った型と、サーバー（.env がない）で計った型を比べ、違うと
// 「Configure expo-updates」で止まる。.env の値（通知サーバーの URL など）でネイティブの設定が変わらないかを見る
heading("手元とサーバーで中身の型（fingerprint）が同じか");
{
  const dotenv = {};
  const envFile = path.join(ROOT, ".env");
  if (fs.existsSync(envFile))
    for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m) dotenv[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  const hashWith = (extra) => {
    const r = spawnSync("npx", ["expo-updates", "fingerprint:generate", "--platform", "ios"], {
      cwd: ROOT,
      env: { ...process.env, ...extra, EXPO_NO_DOTENV: "1" },
      encoding: "utf8",
    });
    try {
      return JSON.parse(r.stdout).hash;
    } catch {
      return null;
    }
  };
  const local = hashWith({ ...dotenv, ...productionEnv });
  const server = hashWith({ ...productionEnv });
  if (!local || !server) warn("型を計れませんでした", "npx expo-updates fingerprint:generate --platform ios を実行して、エラーを見る");
  else if (local === server) ok(`同じ（${server.slice(0, 10)}）`);
  else ng("手元の .env で型が変わります（EAS Build の「Configure expo-updates」で止まる）", "ネイティブの設定に効く値を .env から外すか、eas.json の production.env で上書きする");
}

// ─── 利用規約・プライバシーポリシー ─────────────────────────

heading("利用規約・プライバシーポリシー");
{
  const legal = readJson("src/legal/legal.json");
  const sync = spawnSync(process.execPath, [path.join(ROOT, "scripts/make-legal-pages.mjs"), "--check"], { encoding: "utf8" });
  if (sync.status === 0) ok("public/terms.html・privacy.html はアプリの中の文と同じ");
  else ng("public/terms.html・privacy.html がアプリの中の文と違う", "node scripts/make-legal-pages.mjs");
  if (legal.contact) ok(`連絡先：${legal.contact}`);
  else
    warn(
      "連絡先（src/legal/legal.json の contact）が空です",
      "自分だけ（内部テスター）なら今のままで配れる。仲間に配る（外部テスター）前に、ベータ審査で求められる連絡先（メール・Nostr のアカウントなど）を書いて、node scripts/make-legal-pages.mjs を実行する",
    );
}

// ─── iOS のプロジェクト ───────────────────────────────────

if (quick) {
  heading("iOS のプロジェクト（--quick のため見ていません）");
} else {
  heading("iOS のプロジェクト（expo prebuild で作って中を見る）");
  const r = spawnSync("npx", ["expo", "prebuild", "--platform", "ios", "--no-install", "--clean"], {
    cwd: ROOT,
    env: { ...process.env, ...productionEnv, CI: "1" },
    encoding: "utf8",
  });
  const dir = path.join(ROOT, "ios");
  const app = r.status === 0 && fs.existsSync(dir) ? fs.readdirSync(dir).find((d) => fs.existsSync(path.join(dir, d, "Info.plist"))) : null;
  if (!app) ng("iOS のプロジェクトを作れませんでした", String(r.stderr || r.stdout).trim().split("\n").slice(-4).join(" / "));
  else {
    const plist = fs.readFileSync(path.join(dir, app, "Info.plist"), "utf8");
    const has = (key) => new RegExp(`<key>${key}</key>\\s*<string>[^<]+</string>`).test(plist);
    // 使っている部品が API を含むものは、使わなくても説明文がないと App Store Connect が受け付けない（ITMS-90683）
    for (const [key, what] of [
      ["NSFaceIDUsageDescription", "Face ID"],
      ["NSPhotoLibraryUsageDescription", "写真ライブラリ"],
      ["NSCameraUsageDescription", "カメラ"],
      ["NSMicrophoneUsageDescription", "マイク"],
    ]) {
      if (has(key)) ok(`${what}の説明文（${key}）`);
      else ng(`${what}の説明文（${key}）がない`, "app.json の infoPlist か、app.config.js の UNUSED_PURPOSES に足す");
    }
    if (/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<true\/>/.test(plist)) ok("Info.plist の暗号化の申告");
    if (/<key>NSAllowsArbitraryLoads<\/key>\s*<true\/>/.test(plist)) warn("http の通信をすべて許している（NSAllowsArbitraryLoads）");
    const manifest = path.join(dir, app, "PrivacyInfo.xcprivacy");
    const privacy = fs.existsSync(manifest) ? fs.readFileSync(manifest, "utf8") : "";
    const needed = ["UserDefaults", "FileTimestamp", "SystemBootTime", "DiskSpace"].filter((c) => !privacy.includes(`NSPrivacyAccessedAPICategory${c}`));
    if (!privacy) ng("プライバシーマニフェスト（PrivacyInfo.xcprivacy）がない", "app.json の ios.privacyManifests");
    else if (needed.length) ng(`プライバシーマニフェストに足りない項目：${needed.join("・")}`, "app.json の ios.privacyManifests に足す（ITMS-91053）");
    else ok("プライバシーマニフェスト（理由の申告が要る API 4 つ）");
    const ent = fs.readdirSync(path.join(dir, app)).find((f) => f.endsWith(".entitlements"));
    const entText = ent ? fs.readFileSync(path.join(dir, app, ent), "utf8") : "";
    const nfcFormats = entText.match(/<key>com\.apple\.developer\.nfc\.readersession\.formats<\/key>\s*<array>([\s\S]*?)<\/array>/);
    if (nfcFormats) {
      // Apple は NFC の権限の NDEF を受け付けない（ITMS-90778「NDEF is disallowed」。2026-11-19、ビルド 13 が失敗した）
      if (nfcFormats[1].includes("<string>NDEF</string>")) ng("NFC の権限に NDEF が入っている（Apple の処理で「失敗」になる）", "app.json の react-native-nfc-manager に \"includeNdefEntitlement\": false");
      else ok("NFC の権限（TAG だけ）");
    }
    const push = entText.includes("aps-environment");
    ok(push ? "プッシュ通知（Expo Push）の権限あり：EAS がプッシュの鍵を作る" : "プッシュ通知の権限なし（通知は ntfy で受け取る）");
  }
}

// ─── 手元のコード ─────────────────────────────────────────

heading("手元のコード");
{
  const status = spawnSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
  const dirty = status.stdout.split("\n").filter(Boolean);
  if (dirty.length) warn(`コミットしていない変更が ${dirty.length} 件あります`, "EAS は手元のファイルをそのまま送る。設定 → アプリの情報 の build に出るのは最後のコミット");
  else ok("変更はすべてコミット済み");
  const branch = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  if (branch) ok(`ブランチ：${branch}`);
}

console.log("");
if (errors) {
  console.log(`× が ${errors} 件あります。直してから、もう一度 npm run testflight:check を実行してください。`);
  process.exit(1);
}
console.log("点検は通りました。npm run testflight でビルドして TestFlight に送れます（docs/development.md の 3 章）。");
