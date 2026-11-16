// 文字スタンプ（Misskey の「文字絵文字」の形）を 1 枚ずつ透明な PNG（160px）に書き出す（assets/stamps/moji_*.png）。
// 太い丸ゴシック（M PLUS Rounded 1c Black、OFL）に、白い縁どりと濃い外の線。文字が長いときは 2 行にして、幅いっぱいに伸ばす
// 使い方: cd scripts/stamps && node render-moji.mjs（Chromium が要る。開発用。ONLY=id,id で一部だけ）
// 書き出したあと node ../make-stamp-module.mjs で src/nostr/stamps/data.ts を作り直す
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

import { MOJI } from "./moji.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const font = path.resolve(here, "../../node_modules/@expo-google-fonts/m-plus-rounded-1c/900Black/MPLUSRounded1c_900Black.ttf");
const out = path.resolve(here, "../../assets/stamps");

/** 色を暗くする（外の線の色） */
function darken(hex, k = 0.55) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.round(v * k).toString(16).padStart(2, "0");
  return `#${c((n >> 16) & 255)}${c((n >> 8) & 255)}${c(n & 255)}`;
}

function svg(m) {
  const { lines, color, tilt = 0 } = m;
  const size = 160;
  const pad = 14;
  const lineH = lines.length === 1 ? 92 : 64;
  const top = (size - lineH * lines.length) / 2;
  const rows = lines
    .map((t, i) => {
      const y = top + lineH * (i + 0.8);
      // 1 文字なら大きく、長い行は幅いっぱいに縮める
      const fit = t.length > 1 ? `textLength="${size - pad * 2}" lengthAdjust="spacingAndGlyphs"` : "";
      const fs = lines.length === 1 ? (t.length === 1 ? 104 : 86) : 62;
      const common = `x="${size / 2}" y="${y}" text-anchor="middle" font-size="${fs}" ${fit}`;
      return `
        <text ${common} fill="none" stroke="${darken(color)}" stroke-width="20" stroke-linejoin="round">${t}</text>
        <text ${common} fill="none" stroke="#fff" stroke-width="12" stroke-linejoin="round">${t}</text>
        <text ${common} fill="${color}">${t}</text>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <g transform="rotate(${tilt} 80 80)" font-family="Moji">${rows}</g></svg>`;
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const p = await browser.newPage({ viewport: { width: 160, height: 160 }, deviceScaleFactor: 1 });
const only = process.env.ONLY?.split(",");
for (const m of MOJI.filter((x) => !only || only.includes(x.id))) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    @font-face{font-family:Moji;src:url(file://${font})}
    html,body{margin:0;background:transparent}
  </style></head><body>${svg(m)}</body></html>`;
  fs.writeFileSync(path.join(here, "one.html"), html);
  await p.goto(`file://${path.join(here, "one.html")}`);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(80);
  await p.screenshot({ path: path.join(out, `moji_${m.id}.png`), omitBackground: true });
}
fs.rmSync(path.join(here, "one.html"), { force: true });
await browser.close();
console.log(`wrote ${MOJI.length} moji stamps`);
