// Android 版のアイコンを作る：assets/icon/noroshi-square.svg・noroshi-small.svg から、assets/android/ に書く。
//   node scripts/make-android-icons.mjs
// - icon-background.png：形が変わるアイコン（adaptive icon）の地。夜空だけ
// - icon-foreground.png：丘・煙・炎。見える範囲（108dp のうち真ん中の 72dp）に iPhone のアイコンと同じ構図で収め、
//   丘は外まで描いておく（ランチャーが絵を少し動かしても端が切れて見えないように）
// - icon-monochrome.png：Android 13 以降の「テーマアイコン」用。煙と炎の形だけ（色は OS が付ける）
// - notification-icon.png：通知の小さなアイコン。白い煙と炎だけ（Android は形だけを使う）
// 絵を描くのは Playwright の Chromium（ほかの道具は足さない）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "assets/android");
const square = fs.readFileSync(path.join(ROOT, "assets/icon/noroshi-square.svg"), "utf8");
const small = fs.readFileSync(path.join(ROOT, "assets/icon/noroshi-small.svg"), "utf8");

const sky = square.match(/<linearGradient[\s\S]*?<\/linearGradient>/)[0];
const scene = square.match(/<g id="scene">[\s\S]*?<\/g>/)[0];
// 簡略版から、煙（circle）と炎（path の 2 つめ以降）だけを取り出す。丘（最初の path）は使わない
const smallShapes = [...small.matchAll(/<(circle|path)[^>]*\/>/g)].map((m) => m[0]).slice(1);
const white = (shapes) => shapes.map((s) => s.replace(/fill="[^"]*"/, 'fill="#ffffff"')).join("\n");

// 108dp のうち見える 72dp（2/3）に 512 の絵を収める
const FG = (1024 * 2) / 3 / 512;
const FG_OFFSET = (1024 - 512 * FG) / 2;

const files = {
  "icon-background.png": {
    size: 1024,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="1024" height="1024">
      <defs>${sky}</defs><rect width="512" height="512" fill="url(#sky)"/></svg>`,
  },
  "icon-foreground.png": {
    size: 1024,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <g transform="translate(${FG_OFFSET} ${FG_OFFSET}) scale(${FG})">${scene}</g></svg>`,
  },
  // テーマアイコンは、見える範囲のさらに内側（66dp の円）に収める。煙と炎（174〜364 × 44〜354）の真ん中を、アイコンの真ん中に置く
  "icon-monochrome.png": {
    size: 1024,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
      <g transform="translate(81.6 193.6) scale(1.6)">${white(smallShapes)}</g></svg>`,
  },
  // 通知のアイコンは 24dp いっぱいに使う（簡略版の煙と炎が収まる 107〜431 × 37〜361 を切り出す）
  "notification-icon.png": {
    size: 96,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="107 37 324 324" width="96" height="96">
      ${white(smallShapes)}</svg>`,
  },
};

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
for (const [name, { size, svg }] of Object.entries(files)) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.screenshot({ path: path.join(OUT, name), omitBackground: true });
  await page.close();
  console.log(`書きました：assets/android/${name}`);
}
await browser.close();
