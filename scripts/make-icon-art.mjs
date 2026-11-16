// アイコンの原本の SVG（assets/icon/noroshi-art.svg・noroshi-mark.svg）を 1024 四方の PNG にする。
//   node scripts/make-icon-art.mjs   → そのあと python3 scripts/make-app-icons.py
// Playwright の Chromium で描く（PLAYWRIGHT_CHROMIUM か /opt/pw-browsers/chromium があればそれを使う）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.env.PLAYWRIGHT_CHROMIUM || (fs.existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
for (const [src, out, transparent] of [
  ["assets/icon/noroshi-art.svg", "assets/icon/noroshi-art.png", false],
  ["assets/icon/noroshi-mark.svg", "assets/icon/noroshi-mark.png", true],
]) {
  const svg = fs.readFileSync(path.join(ROOT, src), "utf8").replace(/<!--[\s\S]*?-->\s*/g, "");
  await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{width:1024px;height:1024px;display:block}</style>${svg}`);
  await page.screenshot({ path: path.join(ROOT, out), omitBackground: transparent, clip: { x: 0, y: 0, width: 1024, height: 1024 } });
  console.log("書きました：", out);
}
await browser.close();
