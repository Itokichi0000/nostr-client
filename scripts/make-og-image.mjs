// 紹介サイトを X などに貼ったときのカードの画像（1200×630）を作る。
// 原本は site/og/og.html。Playwright の Chromium で撮って site/intro/img/og.jpg に書き出す。
// 使い方：node scripts/make-og-image.mjs（あとで node scripts/make-help-site.mjs で site/dist に写す）
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "site/og/og.html");
const OUT = path.join(ROOT, "site/intro/img/og.jpg");

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.goto("file://" + SRC);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: OUT, type: "jpeg", quality: 88 });
  console.log("書き出しました：" + path.relative(ROOT, OUT));
} finally {
  await browser.close();
}
