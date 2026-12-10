// src の正規表現が、意地悪な入力で止まらないかを確かめる（npm run check:native の続きで動く）。
//
// ほかの人が書いた文（投稿・記事・リレーの URL・DM）に当てる正規表現は、/\s+$/・/\/+$/・/[…]+$/ のように
// 「同じ文字を取り合う繰り返し ＋ 末尾」の形だと、途中に同じ文字が長く続く文で時間が 2 乗で増え、
// 開いただけで画面が止まる（2026-11-02 に 7 か所見つけた。4 万個の空白で 1.3 秒、iPhone ではもっと）。
// src の正規表現リテラルを全部取り出し、2 万文字の意地悪な入力（空白・記号・「[」などの繰り返し）で時間を測る。
// 1 つでも LIMIT_MS を超えたら失敗する。直し方：trimEnd / trimStart、lib/urlParts.ts の stripTrailingSlashes、
// 後ろから数えるループ、量指定子に上限、取り合う文字をかっこの中から外す（markdown.ts の INLINE を参照）
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const LIMIT_MS = 60;
const N = 20_000;
const UNITS = [" ", "a", "#", ":", "1", "\n", ".", "/", "-", "_", "@", "&", "*", "~", "ー", "あ", "\t", "=", "[", "(", "!", "?", "%", "nostr:", "http://", "a ", " a", "\n\n", "**", "__", "# ", ":a", "a:", "\\", "'", '"', "<", ">", "|", ",", "0.", "[a", "![", "`a", "**a"];
// 長い繰り返しのあとに空白（`https://aaaa… x`）：同じ文字を取り合う量指定子が、最後の空白で全部やり直す形（Kemuri のリンクのステッカーで見逃した）
const WRAPS = [(x) => x, (x) => `a${x}!`, (x) => `${x}\u0000`, (x) => `#${x}`, (x) => `nostr:${x}`, (x) => `https://${x}`, (x) => `https://${x} x`];

function files(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) files(p, out);
    else if (/\.(ts|tsx)$/.test(f)) out.push(p);
  }
  return out;
}

const found = [];
for (const file of files(SRC)) {
  const text = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (n) => {
    if (n.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
      found.push({ where: `${path.relative(ROOT, file)}:${line + 1}`, text: n.text });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

const slow = [];
for (const r of found) {
  let re;
  try {
    const m = /^\/(.*)\/([a-z]*)$/s.exec(r.text);
    re = new RegExp(m[1], m[2].replace(/[gy]/g, ""));
  } catch {
    continue;
  }
  let worst = 0;
  let input = "";
  outer: for (const u of UNITS) {
    for (const wrap of WRAPS) {
      const s = wrap(u.repeat(Math.ceil(N / u.length)));
      const t = performance.now();
      try {
        re.test(s);
        s.replace(re, "");
      } catch {
        // 例外は時間に数えない
      }
      const ms = performance.now() - t;
      if (ms > worst) {
        worst = ms;
        input = `${JSON.stringify(u)} × ${Math.ceil(N / u.length)}`;
      }
      if (worst > LIMIT_MS * 10) break outer;
    }
  }
  if (worst > LIMIT_MS) slow.push({ ...r, worst, input });
}

if (slow.length === 0) {
  console.log(`○ src の正規表現 ${found.length} 個は、2 万文字の意地悪な入力でも ${LIMIT_MS}ms 以内`);
} else {
  for (const r of slow) console.log(`× ${r.where} ${r.text.slice(0, 100)}：${r.worst.toFixed(0)}ms（${r.input}）`);
  console.log(`\n${slow.length} 個の正規表現が、長い入力で止まります（直し方は scripts/regex-check.mjs のいちばん上）`);
  process.exit(1);
}
