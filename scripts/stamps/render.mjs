// のろしスタンプを 1 枚ずつ透明な PNG（160px）に書き出す（assets/stamps/）。
// 使い方: cd scripts/stamps && node render.mjs（playwright-core と Chromium が要る。開発用）
// 書き出したあと node ../make-stamp-module.mjs で src/nostr/stamps/data.ts を作り直す
import fs from "node:fs";
import { chromium } from "playwright-core";
import { page, stamp, STAMPS } from "./art.mjs";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium-1194/chrome-linux/chrome", args: ["--no-sandbox", "--allow-file-access-from-files"] });
const p = await browser.newPage({ viewport: { width: 160, height: 160 }, deviceScaleFactor: 1 });
// ONLY=id,id で一部だけ書き出す（前の絵はそのまま）
const only = process.env.ONLY?.split(",");
for (const s of STAMPS.filter((x) => !only || only.includes(x.id))) {
  const html = page(`<div style="width:160px;height:160px;display:flex;align-items:center;justify-content:center"><div style="width:144px;height:144px">${stamp(s.id, 144)}</div></div>`, "transparent");
  fs.writeFileSync("one.html", html);
  await p.goto(`file://${process.cwd()}/one.html`);
  await p.waitForTimeout(150);
  await p.screenshot({ path: `../../assets/stamps/${s.id}.png`, omitBackground: true });
}
await browser.close();
