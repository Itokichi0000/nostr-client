// お笑いのスタンプ（座布団一枚・ハリセン）を 1 枚ずつ透明な PNG（160px）に書き出す（assets/stamps/zabuton.png・harisen.png）。
// 使い方: cd scripts/stamps && node render-comic.mjs（Chromium が要る。開発用）。
// 書き出したあと python3 quantize.py zabuton harisen で 48 色に減らし、node ../make-stamp-module.mjs で src/nostr/stamps/data.ts を作り直す
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

import { COMIC } from "./comic.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const font = path.resolve(here, "../../node_modules/@expo-google-fonts/m-plus-rounded-1c/900Black/MPLUSRounded1c_900Black.ttf");
const out = path.resolve(here, "../../assets/stamps");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const p = await browser.newPage({ viewport: { width: 160, height: 160 }, deviceScaleFactor: 1 });
for (const c of COMIC) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    @font-face{font-family:Moji;src:url(file://${font})}
    html,body{margin:0;background:transparent}
  </style></head><body><svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">${c.svg()}</svg></body></html>`;
  fs.writeFileSync(path.join(here, "one.html"), html);
  await p.goto(`file://${path.join(here, "one.html")}`);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(80);
  await p.screenshot({ path: path.join(out, `${c.id}.png`), omitBackground: true });
}
fs.rmSync(path.join(here, "one.html"), { force: true });
await browser.close();
console.log(`wrote ${COMIC.length} comic stamps`);
