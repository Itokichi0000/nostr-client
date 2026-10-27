// CPU の記録（.cpuprofile）を、元のファイルごと・関数ごとにまとめて出す（重さを調べるための道具）
//   node scripts/profile-top.mjs <記録.cpuprofile> <Web 版のフォルダ（ソースマップ付きで作ったもの）> [件数]
import fs from "node:fs";
import path from "node:path";

import { SourceMapConsumer } from "source-map";

const [file, dist, limitArg] = process.argv.slice(2);
const limit = Number(limitArg ?? 30);
const profile = JSON.parse(fs.readFileSync(file, "utf8"));
const consumers = new Map();
function consumerFor(url) {
  const name = url.split("/").pop();
  if (!name?.endsWith(".js")) return null;
  if (consumers.has(name)) return consumers.get(name);
  const found = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === `${name}.map`) found.push(p);
    }
  };
  walk(dist);
  const c = found[0] ? new SourceMapConsumer(JSON.parse(fs.readFileSync(found[0], "utf8"))) : null;
  consumers.set(name, c);
  return c;
}
const where = (cf) => {
  const c = consumerFor(cf.url);
  if (!c) return { file: cf.url ? cf.url.split("/").pop() : "(native)", name: cf.functionName || "(anon)" };
  const o = c.originalPositionFor({ line: cf.lineNumber + 1, column: cf.columnNumber });
  const src = (o.source ?? "?").replace(/^.*node_modules\//, "nm/").replace(/^.*\/src\//, "src/");
  return { file: src, name: o.name || cf.functionName || "(anon)", line: o.line };
};
const self = new Map();
const byFile = new Map();
/** アプリのファイル（src/）ごとの、そこから呼んだ先も含めた時間（React の描き直しが、どの部品のためかを見る） */
const ownFiles = new Map();
let total = 0;
const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const whereCache = new Map();
const whereOf = (n) => {
  if (!whereCache.has(n.id)) whereCache.set(n.id, where(n.callFrame));
  return whereCache.get(n.id);
};
profile.samples.forEach((id, i) => {
  const dt = profile.timeDeltas[i] ?? 0;
  total += dt;
  const n = nodes.get(id);
  const w = whereOf(n);
  const key = `${w.file}:${w.line ?? ""} ${w.name}`;
  self.set(key, (self.get(key) ?? 0) + dt);
  byFile.set(w.file, (byFile.get(w.file) ?? 0) + dt);
  const seen = new Set();
  for (let cur = id; cur !== undefined; cur = parent.get(cur)) {
    const f = whereOf(nodes.get(cur)).file;
    if (f.startsWith("src/") && !seen.has(f)) {
      seen.add(f);
      ownFiles.set(f, (ownFiles.get(f) ?? 0) + dt);
    }
  }
});
const show = (m) =>
  [...m].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k, t]) => `${(t / 1000).toFixed(0).padStart(7)}ms ${((100 * t) / total).toFixed(1).padStart(5)}%  ${k}`).join("\n");
console.log(
  `合計 ${(total / 1000).toFixed(0)}ms\n--- ファイルごと（その中で使った時間）\n${show(byFile)}\n--- アプリのファイルごと（呼んだ先も含む）\n${show(ownFiles)}\n--- 関数ごと\n${show(self)}`,
);
