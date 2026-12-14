// 自分で試した EAS Update を、みんな（外部テスターの人、channel production）に届ける。
//
//   npm run update:promote               … channel preview のいちばん新しい iPhone の更新を、channel production に写す
//   npm run update:promote -- --android  … Android の更新も写す
//
// 写すのは、自分用（preview）のビルドで動いていたものと同じ JavaScript（束ね直さない）。
// 届くのは、型（runtimeVersion）が同じ production のビルドだけ。
// まちがえたときは npx eas-cli@27.11.0 update:rollback --channel production で戻す。
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const platforms = args.includes("--android") ? ["ios", "android"] : ["ios"];

const npx = (a, opts = {}) => spawnSync("npx", ["eas-cli@27.11.0", ...a], { cwd: ROOT, encoding: "utf8", ...opts });
const stop = (s) => {
  console.error(`\n× ${s}`);
  process.exit(1);
};

for (const platform of platforms) {
  const label = platform === "ios" ? "iPhone" : "Android";
  // 何を写すかを先に見せる
  const list = npx(["update:list", "--branch", "preview", "--platform", platform, "--limit", "1", "--json", "--non-interactive"]);
  let latest;
  try {
    const v = JSON.parse(list.stdout);
    latest = Array.isArray(v) ? v[0] : (v?.currentPage?.[0] ?? null);
  } catch {
    latest = null;
  }
  if (latest) console.log(`${label}：写すもの「${latest.message ?? "?"}」（${latest.createdAt ?? ""}）`);
  else console.log(`${label}：preview のいちばん新しい更新を写します`);

  const r = npx(["update:republish", "--channel", "preview", "--destination-channel", "production", "--platform", platform, "--non-interactive"], { stdio: "inherit" });
  if (r.status !== 0) stop(`${label} の更新を写せませんでした（上のエラーを見てください。npx eas-cli@27.11.0 login でログインしているか）`);
}
console.log(`
みんな（channel production）に届けました。外部テスターの人の Noroshi は、開いたときに取りに行きます。
まちがえたときは npx eas-cli@27.11.0 update:rollback --channel production で戻せます。`);
