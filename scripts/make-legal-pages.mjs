// 利用規約・プライバシーポリシーの Web のページ（public/terms.html・privacy.html）を、
// アプリの中と同じ文（src/legal/legal.json）から作る。App Store Connect には privacy.html の URL を入れる。
//
//   node scripts/make-legal-pages.mjs          書き出す
//   node scripts/make-legal-pages.mjs --check  書き出したものが legal.json と合っているかだけを見る（合っていなければ 1 で終わる）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const legal = JSON.parse(fs.readFileSync(path.join(ROOT, "src/legal/legal.json"), "utf8"));

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// 色は src/theme/themes.ts のライト・ダークと同じ
const STYLE = `
:root{--page:#f1eef5;--panel:#fff;--fg:#2f2a3b;--sub:#8f899c;--accent:#ff7a2f;--line:#ebe6f0}
@media (prefers-color-scheme:dark){:root{--page:#0f0c1c;--panel:#1b1729;--fg:#ece7f7;--sub:#8f88a8;--accent:#ff8a3d;--line:#2a2540}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--fg);font-family:-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;line-height:1.75}
main{max-width:720px;margin:0 auto;padding:32px 16px 48px}
h1{font-size:26px;margin:0 0 4px}
.updated{color:var(--sub);font-size:13px;margin:0 0 20px}
section{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:14px 18px;margin:14px 0}
h2{font-size:17px;margin:4px 0 8px}
p{margin:8px 0;overflow-wrap:anywhere}
nav{display:flex;gap:16px;flex-wrap:wrap;margin-top:24px}
a{color:var(--accent);font-weight:700}
`;

function page(doc) {
  const text = legal[doc];
  const other = doc === "terms" ? ["privacy", "プライバシーポリシー"] : ["terms", "利用規約"];
  const sections = text.sections
    .map((s) => `<section>\n<h2>${esc(s.h)}</h2>\n${s.p.map((p) => `<p>${esc(p)}</p>`).join("\n")}\n</section>`)
    .join("\n");
  const contact = legal.contact ? `<p>連絡先：${esc(legal.contact)}</p>\n` : "";
  return `<!doctype html>
<!-- scripts/make-legal-pages.mjs が src/legal/legal.json から作ったもの。直接直さない -->
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(text.title)} — Noroshi</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${esc(text.title)}</h1>
<p class="updated">Noroshi（のろし） · 最終更新：${esc(legal.updated)}</p>
<p>${esc(text.lead)}</p>
${sections}
${contact}<nav><a href="/${other[0]}.html">${other[1]}</a><a href="/">Noroshi を開く</a></nav>
</main>
</body>
</html>
`;
}

const check = process.argv.includes("--check");
let stale = 0;
for (const doc of ["terms", "privacy"]) {
  const file = path.join(ROOT, "public", `${doc}.html`);
  const html = page(doc);
  if (check) {
    const now = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (now !== html) {
      console.error(`public/${doc}.html が src/legal/legal.json と合っていません。node scripts/make-legal-pages.mjs で作り直してください`);
      stale += 1;
    }
  } else {
    fs.writeFileSync(file, html);
    console.log(`public/${doc}.html を書き出しました`);
  }
}
if (stale) process.exit(1);
