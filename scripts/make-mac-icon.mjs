// Mac 版（desktop/）のアイコンを作る：assets/icon/noroshi-square.svg を、Apple の形
// （1024 四方の中に、角を丸めた 824 四方の絵と、うすい影）に収めて desktop/icons/icon.png に書く。
//   node scripts/make-mac-icon.mjs
// 絵を描くのは Playwright の Chromium（ほかの道具は足さない）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const svg = fs.readFileSync(path.join(ROOT, "assets/icon/noroshi-square.svg"), "utf8");
const out = path.join(ROOT, "desktop/icons/icon.png");

const html = `<!doctype html><html><body style="margin:0;background:transparent">
<div style="width:1024px;height:1024px;display:flex;align-items:center;justify-content:center">
  <div style="width:824px;height:824px;border-radius:185px;overflow:hidden;box-shadow:0 10px 24px rgba(0,0,0,.28)">
    ${svg.replace('width="512" height="512"', 'width="824" height="824"')}
  </div>
</div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await page.setContent(html);
fs.mkdirSync(path.dirname(out), { recursive: true });
await page.screenshot({ path: out, omitBackground: true });
await browser.close();
console.log(`書きました：${path.relative(ROOT, out)}`);
