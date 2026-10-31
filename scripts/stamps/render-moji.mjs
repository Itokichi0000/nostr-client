// 文字スタンプ（Misskey の「文字絵文字」の形）を 1 枚ずつ透明な PNG（160px）に書き出す（assets/stamps/moji_*.png）。
// 太い丸ゴシック（M PLUS Rounded 1c Black、OFL）に、白い縁どりと濃い外の線。文字が長いときは 2 行にして、幅いっぱいに伸ばす
// 使い方: cd scripts/stamps && node render-moji.mjs（Chromium が要る。開発用。ONLY=id,id で一部だけ）
// 漫画の効果音（moji.mjs の manga: true）は、太い黒の縁取りと斜めの文字・後ろの飾りで描く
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

/** 漫画の効果音の後ろの飾り（160 四方）。ぎざぎざの爆発・ゴゴゴの気・きらめき・縦の線・ハート */
function deco(kind, color) {
  if (kind === "burst") {
    const pts = [];
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const r = i % 2 === 0 ? 78 : 50 + (i % 4) * 4;
      pts.push(`${(80 + Math.cos(a) * r).toFixed(1)},${(80 + Math.sin(a) * r * 0.82).toFixed(1)}`);
    }
    return `<polygon points="${pts.join(" ")}" fill="#fff4b0" stroke="#1b1020" stroke-width="5" stroke-linejoin="round"/>`;
  }
  if (kind === "aura") {
    // ゴゴゴゴの、ゆらゆら立ちのぼる気
    return [18, 46, 114, 142]
      .map((x, i) => `<path d="M${x} 150 q${i % 2 ? 10 : -10} -24 0 -48 q${i % 2 ? -10 : 10} -24 0 -48" fill="none" stroke="${color}" stroke-width="6" stroke-linecap="round" opacity=".55"/>`)
      .join("");
  }
  if (kind === "sparkle") {
    const star = (x, y, r) =>
      `<path d="M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r}Z" fill="#fff" stroke="#1b1020" stroke-width="3" stroke-linejoin="round"/>`;
    return star(132, 30, 20) + star(26, 128, 14) + star(140, 132, 10);
  }
  if (kind === "lines") {
    // ガーンの、上から落ちる縦の線
    return [14, 30, 46, 114, 130, 146]
      .map((x, i) => `<line x1="${x}" y1="4" x2="${x}" y2="${54 + (i % 3) * 14}" stroke="#1b1020" stroke-width="4" stroke-linecap="round"/>`)
      .join("");
  }
  if (kind === "heart")
    return `<path d="M80 146 C20 108 8 72 34 52 C52 38 72 46 80 62 C88 46 108 38 126 52 C152 72 140 108 80 146Z" fill="#ffd3e4" stroke="#1b1020" stroke-width="4" stroke-linejoin="round"/>`;
  return "";
}

/** 漫画の効果音：太い黒の縁取り・白い縁・色の文字を、斜めにずらして描く（描き文字の形） */
function mangaSvg({ lines, color, tilt = 0, deco: kind = "none" }) {
  const size = 160;
  const pad = lines.length === 1 ? 18 : 24;
  const lineH = lines.length === 1 ? 92 : 60;
  const top = (size - lineH * lines.length) / 2;
  const rows = lines
    .map((t, i) => {
      const y = top + lineH * (i + 0.8);
      const fit = [...t].length > 1 ? `textLength="${size - pad * 2}" lengthAdjust="spacingAndGlyphs"` : "";
      const fs = lines.length === 1 ? 80 : 54;
      const common = `x="${size / 2}" y="${y}" text-anchor="middle" font-size="${fs}" ${fit}`;
      // 影を右下にずらして、文字が飛び出して見えるようにする
      return `
        <text ${common} transform="translate(5 5)" fill="#1b1020" stroke="#1b1020" stroke-width="22" stroke-linejoin="round">${t}</text>
        <text ${common} fill="none" stroke="#1b1020" stroke-width="22" stroke-linejoin="round">${t}</text>
        <text ${common} fill="none" stroke="#fff" stroke-width="11" stroke-linejoin="round">${t}</text>
        <text ${common} fill="${color}">${t}</text>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    ${deco(kind, color)}
    <g transform="rotate(${tilt} 80 80) skewX(-10) translate(14 0)" font-family="Moji">${rows}</g></svg>`;
}

function svg(m) {
  if (m.manga) return mangaSvg(m);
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
