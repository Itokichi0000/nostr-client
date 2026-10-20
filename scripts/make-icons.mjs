#!/usr/bin/env node
// ドット絵アイコン（src/components/icons/data.ts）を作り直す。
//   npm pack pixelarticons && tar xzf pixelarticons-*.tgz
//   node scripts/make-icons.mjs package/svg src/components/icons/data.ts
// pixelarticons（MIT）の SVG は縦横の線だけでできているので、24×24 の格子に塗ってから
// 長方形の並び（1 本のパス）に直す。filled: true は外側から塗りつぶして内側も塗った版。
import fs from "node:fs";

const DIR = process.argv[2];
const OUT = process.argv[3];
if (!DIR) {
  console.error("usage: node scripts/make-icons.mjs <pixelarticons/svg> [out.ts]");
  process.exit(1);
}



function parsePaths(svg) {
  const ds = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);
  const rects = [...svg.matchAll(/<rect([^>]*)\/>/g)].map((m) => m[1]);
  return { ds, rects };
}

/** パスを多角形（頂点の列）の集まりにする */
function polygons(d) {
  const toks = d.match(/[MmHhVvLlZz]|-?\d*\.?\d+/g);
  const polys = [];
  let cur = null;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let cmd = "";
  for (let i = 0; i < toks.length; ) {
    const t = toks[i];
    if (/[A-Za-z]/.test(t)) {
      cmd = t;
      i++;
      if (cmd === "Z" || cmd === "z") {
        if (cur) polys.push(cur);
        cur = null;
        x = sx;
        y = sy;
      }
      continue;
    }
    const n = Number(t);
    switch (cmd) {
      case "M":
      case "m": {
        const nx = cmd === "M" ? n : x + n;
        const ny = cmd === "M" ? Number(toks[i + 1]) : y + Number(toks[i + 1]);
        i += 2;
        if (cur) polys.push(cur);
        x = nx;
        y = ny;
        sx = x;
        sy = y;
        cur = [[x, y]];
        cmd = cmd === "M" ? "L" : "l";
        break;
      }
      case "L":
      case "l": {
        x = cmd === "L" ? n : x + n;
        y = cmd === "L" ? Number(toks[i + 1]) : y + Number(toks[i + 1]);
        i += 2;
        cur.push([x, y]);
        break;
      }
      case "H":
        x = n;
        i++;
        cur.push([x, y]);
        break;
      case "h":
        x += n;
        i++;
        cur.push([x, y]);
        break;
      case "V":
        y = n;
        i++;
        cur.push([x, y]);
        break;
      case "v":
        y += n;
        i++;
        cur.push([x, y]);
        break;
      default:
        throw new Error(`unsupported ${cmd}`);
    }
  }
  if (cur) polys.push(cur);
  return polys;
}

function inside(polys, px, py) {
  // 偶奇規則
  let c = false;
  for (const p of polys) {
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xi, yi] = p[i];
      const [xj, yj] = p[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}

function rasterize(name) {
  const svg = fs.readFileSync(`${DIR}/${name}.svg`, "utf8");
  const { ds, rects } = parsePaths(svg);
  const grid = Array.from({ length: 24 }, () => Array(24).fill(0));
  for (const d of ds) {
    // パスごとに偶奇で塗り、重ねる（nonzero に近い結果）
    const polys = polygons(d);
    for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) if (inside(polys, x + 0.5, y + 0.5)) grid[y][x] = 1;
  }
  for (const r of rects) {
    const a = (k) => Number(r.match(new RegExp(`\\s${k}="([^"]+)"`))?.[1] ?? 0);
    const [x0, y0, w, h] = [a("x"), a("y"), a("width"), a("height")];
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) grid[y][x] = 1;
  }
  return grid;
}

/** 外側から塗りつぶして、囲まれた内側も 1 にする（塗りつぶし版） */
function filled(grid) {
  const out = grid.map((r) => [...r]);
  const seen = Array.from({ length: 24 }, () => Array(24).fill(false));
  const stack = [];
  for (let i = 0; i < 24; i++) stack.push([i, 0], [i, 23], [0, i], [23, i]);
  while (stack.length) {
    const [x, y] = stack.pop();
    if (x < 0 || y < 0 || x > 23 || y > 23 || seen[y][x] || grid[y][x]) continue;
    seen[y][x] = true;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) if (!seen[y][x]) out[y][x] = 1;
  return out;
}

function ascii(grid) {
  return grid.map((r) => r.map((v) => (v ? "█" : "·")).join("")).join("\n");
}

/** 行ごとの連続した塗りを [x, y, w] の並びにする（2px 単位に縮められるときは縮める） */
function runs(grid) {
  const out = [];
  for (let y = 0; y < 24; y++) {
    let x = 0;
    while (x < 24) {
      if (!grid[y][x]) {
        x++;
        continue;
      }
      let w = 0;
      while (x + w < 24 && grid[y][x + w]) w++;
      out.push([x, y, w]);
      x += w;
    }
  }
  return out;
}

// アプリでの名前 → pixelarticons のファイル名（filled: 内側も塗った版を作る）
const ICONS = {
  reply: { src: "comment" },
  repost: { src: "reload" },
  heart: { src: "heart" },
  "heart-filled": { src: "heart", filled: true },
  zap: { src: "zap" },
  "zap-filled": { src: "zap", filled: true },
  more: { src: "more-horizontal" },
  search: { src: "search" },
  close: { src: "close" },
  "arrow-up": { src: "arrow-up" },
  copy: { src: "copy" },
  share: { src: "share" },
  trash: { src: "trash" },
  link: { src: "link" },
  mail: { src: "mail" },
  bell: { src: "bell" },
  image: { src: "image" },
  "eye-off": { src: "eye-off" },
  bookmark: { src: "bookmark" },
  send: { src: "send" },
  plus: { src: "plus" },
  check: { src: "check" },
  at: { src: "at-sign" },
  hash: { src: "hash" },
  external: { src: "external-link" },
  quote: { src: "quote-text-inline" },
  "chevron-down": { src: "chevron-down" },
  "chevron-right": { src: "chevron-right" },
  user: { src: "avatar-square" },
  lock: { src: "lock" },
  gear: { src: "settings-cog" },
  smile: { src: "smile" },
  play: { src: "play" },
  globe: { src: "globe" },
  edit: { src: "pencil" },
  "user-plus": { src: "avatar-square-plus" },
  "user-x": { src: "avatar-square-x" },
  mute: { src: "bell-off" },
  key: { src: "key" },
  flag: { src: "flag" },
  pin: { src: "map-pin" },
  list: { src: "bulletlist" },
  qr: { src: "qr-code" },
  article: { src: "article" },
  trending: { src: "trending-up" },
  server: { src: "server" },
  "image-plus": { src: "image-2-plus" },
  eye: { src: "eye" },
  users: { src: "human" },
  switch: { src: "switch" },
};

/** 行ごとの連続した塗りを長方形にし、同じ幅のものは縦にまとめて 1 本のパスにする */
function toPath(grid) {
  const rects = [];
  const open = new Map(); // "x,w" → rect
  for (let y = 0; y < 24; y++) {
    const row = [];
    let x = 0;
    while (x < 24) {
      if (!grid[y][x]) {
        x++;
        continue;
      }
      let w = 0;
      while (x + w < 24 && grid[y][x + w]) w++;
      row.push([x, w]);
      x += w;
    }
    const nextOpen = new Map();
    for (const [rx, w] of row) {
      const k = `${rx},${w}`;
      const r = open.get(k);
      if (r && r.y + r.h === y) {
        r.h += 1;
        nextOpen.set(k, r);
      } else {
        const nr = { x: rx, y, w, h: 1 };
        rects.push(nr);
        nextOpen.set(k, nr);
      }
    }
    open.clear();
    for (const [k, v] of nextOpen) open.set(k, v);
  }
  return rects.map((r) => `M${r.x} ${r.y}h${r.w}v${r.h}h${-r.w}z`).join("");
}

const entries = [];
for (const [name, { src, filled: fill }] of Object.entries(ICONS)) {
  let grid = rasterize(src);
  if (fill) grid = filled(grid);
  if (process.env.SHOW?.split(",").includes(name)) console.log(`== ${name}\n${ascii(grid)}`);
  entries.push(`  "${name}": "${toPath(grid)}",`);
}

const ts = `// ドット絵アイコン（24×24 の格子）。pixelarticons（MIT, https://github.com/halfmage/pixelarticons）から
// 使うものだけを取り出し、塗りを長方形の並びにしたもの。scripts/make-icons.mjs で作り直せる。
// heart-filled・zap-filled は元のアイコンの内側を塗ったもの。

export const ICON_PATHS = {
${entries.join("\n")}
} as const;

export type IconName = keyof typeof ICON_PATHS;
`;
if (OUT) fs.writeFileSync(OUT, ts);
else console.log(ts.slice(0, 2000));
