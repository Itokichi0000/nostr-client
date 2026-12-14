// ビルドし直さずに、TestFlight の版へ新しい JavaScript を届ける（EAS Update）。
//
//   npm run update                       … 自分用（channel preview）の iPhone に届ける。説明はいまのコミットの 1 行目
//   npm run update:promote               … 自分で試した preview の更新を、みんな（channel production）に写す
//   npm run update -- --production       … 試さずに、みんな（channel production）へ直に送る
//   npm run update -- "DM の直し"          … 説明を自分で書く
//   npm run update -- --android          … Android（EAS の APK）にも届ける
//   npm run update -- --force            … 同じ型のビルドが見つからなくても・main でなくても送る
//
// 届くのは、ネイティブの部品が同じビルド（runtimeVersion の fingerprint が同じもの）だけ。
// ネイティブの部品・プラグイン・app.json の設定を変えたときは、npm run testflight でビルドし直す。
// 送る前に、いまのコードの型と、EAS にある production のビルドの型を比べ、合うビルドがなければ止める。
//
// 本番の設定（eas.json の production.env）で束ねる。.env は読まない（開発用のリレーなどを本番に混ぜないため）。
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const message = args.find((a) => !a.startsWith("--"));
const platforms = flag("--android") ? ["ios", "android"] : ["ios"];
// はじめは自分用（preview）にだけ送る。外部テスターの人に届くのは、試してから npm run update:promote で写したときだけ
const CHANNEL = flag("--production") ? "production" : "preview";

const say = (s) => console.log(s);
const stop = (s) => {
  console.error(`\n× ${s}`);
  process.exit(1);
};
const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();

// ─── いまのコード ─────────────────────────────────────────
if (git("status", "--porcelain")) stop("コミットしていない変更があります。コミットしてから送ってください（どのコードを届けたかを、コミットで見分けるため）");
const commit = git("rev-parse", "--short", "HEAD");
const subject = git("log", "-1", "--format=%s");
const branch = git("rev-parse", "--abbrev-ref", "HEAD");
// 外の人にも届くので、main に入ったものだけを送る（ためしのブランチ・手元だけのコミットを、全員のアプリに届けない）。
// どうしても送るときは --force
if (!flag("--force")) {
  try {
    execFileSync("git", ["fetch", "--quiet", "origin", "main"], { cwd: ROOT, stdio: "ignore" });
  } catch {
    stop("origin の main を取ってこられませんでした（ネットワークを確かめてください）");
  }
  if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main"))
    stop("いまのコードが origin/main と同じではありません。main に入れて（PR をマージして）から、main で送ってください（--force で送れます）");
}

const eas = JSON.parse(fs.readFileSync(path.join(ROOT, "eas.json"), "utf8"));
const env = {
  ...process.env,
  ...(eas.build?.production?.env ?? {}),
  // .env（開発用のリレー・Bundle ID の上書きなど）を読まない
  EXPO_NO_DOTENV: "1",
  // 設定 → アプリの情報 の「build」に出す（どの更新が入っているかを見分ける）
  EXPO_PUBLIC_BUILD_ID: `${commit} · 更新`,
};
// 通知サーバーの URL も外す（ビルドに入れていないので、更新にだけ入れるとビルドと型が食い違う）
for (const k of ["IOS_BUNDLE_ID", "ANDROID_PACKAGE", "EXPO_PUBLIC_DEV_RELAY_URL", "EXPO_PUBLIC_ALLOW_LOCAL_RELAYS", "EXPO_PUBLIC_METADATA_RELAYS", "EXPO_PUBLIC_NOTIFY_SERVER_URL"]) delete env[k];

say(`届けるもの：${commit}（${branch}）「${message ?? subject}」`);
say(`届け先：channel ${CHANNEL} の ${platforms.map((p) => (p === "ios" ? "iPhone" : "Android")).join("・")}`);

// ─── 部品が package-lock.json のとおりに入っているか ─────────────
// git pull のあと npm ci を忘れると、足りない部品のまま束ねてしまう（npx は足りない expo-updates を別の場所に取りに行き、
// 「Cannot find module 'expo/fingerprint'」で止まった。2026-11-20）
{
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));
  const stale = [];
  for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
    const want = lock.packages?.[`node_modules/${name}`]?.version;
    let have = null;
    try {
      have = JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules", name, "package.json"), "utf8")).version;
    } catch {
      // 入っていない
    }
    if (!have || (want && have !== want)) stale.push(`${name}（${have ?? "なし"} → ${want ?? "?"}）`);
  }
  if (stale.length) stop(`部品が package-lock.json と合っていません。先に npm ci を実行してから、もう一度 npm run update を実行してください\n  ${stale.slice(0, 8).join("\n  ")}${stale.length > 8 ? `\n  ほか ${stale.length - 8} 個` : ""}`);
}

// ─── 型が合うビルドがあるか ───────────────────────────────
const npx = (a, opts = {}) => spawnSync("npx", a, { cwd: ROOT, env, encoding: "utf8", ...opts });
// expo-updates はこのプロジェクトに入っているものを使う（npx に任せると、別の場所に取りに行くことがある）
const updatesCli = (a) => spawnSync(process.execPath, [path.join(ROOT, "node_modules", "expo-updates", "bin", "cli.js"), ...a], { cwd: ROOT, env, encoding: "utf8" });

for (const platform of platforms) {
  const fp = updatesCli(["fingerprint:generate", "--platform", platform]);
  let hash;
  try {
    hash = JSON.parse(fp.stdout).hash;
  } catch {
    stop(`いまのコードの型（fingerprint）を計れませんでした\n${(fp.stderr || "").trim().split("\n").slice(-3).join("\n")}`);
  }
  const label = platform === "ios" ? "iPhone" : "Android";
  const listOf = (extra) => {
    const r = npx(["eas-cli@27.11.0", "build:list", "--platform", platform, "--channel", CHANNEL, "--status", "finished", "--limit", "5", "--json", "--non-interactive", ...extra]);
    try {
      const v = JSON.parse(r.stdout);
      return Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  };
  const same = listOf(["--runtime-version", hash]);
  if (!same) {
    say(`\n！ EAS のビルドの一覧を読めませんでした（npx eas-cli@27.11.0 login でログインしているか確かめてください）。型を確かめずに進みます`);
    continue;
  }
  if (same.length > 0) {
    say(`○ ${label}：同じ型のビルドがあります（型 ${hash.slice(0, 10)}）`);
    continue;
  }
  const any = listOf([]) ?? [];
  const why = any.length === 0 ? `channel ${CHANNEL} の ${label} のビルドがまだありません` : `ネイティブの部品・設定が、いまあるビルドと違います（いまのコードの型 ${hash.slice(0, 10)}）`;
  if (flag("--force")) {
    say(`！ ${label}：${why}。--force なので送りますが、だれにも届きません`);
    continue;
  }
  stop(`${label}：${why}\n  この更新はだれにも届きません。npm run testflight でビルドし直してください（ビルドには今のコードが入ります）`);
}

// ─── 送る ────────────────────────────────────────────────
say("\n本番の設定で束ねて送ります（数分かかります）…\n");
for (const platform of platforms) {
  const r = npx(["eas-cli@27.11.0", "update", "--channel", CHANNEL, "--platform", platform, "--environment", "production", "--message", message ?? subject, "--non-interactive"], { stdio: "inherit" });
  if (r.status !== 0) stop(`${platform === "ios" ? "iPhone" : "Android"} の更新を送れませんでした（上のエラーを見てください）`);
}
say(`
送りました。TestFlight の Noroshi を開くと裏で取りに行き、取り終えると「新しい版を読み込みました」が出ます
（「いま切り替える」を押すか、次に開いたときに切り替わります）。入ったかは 設定 → アプリの情報 の「build」が ${commit} · 更新 になっているかで確かめられます。
${CHANNEL === "preview" ? "届いたのは自分用（preview）のビルドだけです。試して大丈夫なら npm run update:promote で、みんなに届けます。" : "みんな（production）に届けました。"}
まちがえたときは、前のコミットに戻してもう一度 npm run update を実行するか、npx eas-cli@27.11.0 update:rollback で戻せます。`);
