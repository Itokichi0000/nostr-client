// 利用規約・プライバシーポリシーの Web のページ（public/terms.html・privacy.html）を、
// アプリの中と同じ文（src/legal/legal.json）から作る。App Store Connect には privacy.html の URL を入れる。
// 英語のページ（public/terms-en.html・privacy-en.html）は src/legal/legal.en.json から作る（最終更新の日と連絡先は legal.json のもの）。
//
//   node scripts/make-legal-pages.mjs          書き出す
//   node scripts/make-legal-pages.mjs --check  書き出したものが legal.json と合っているかだけを見る（合っていなければ 1 で終わる）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const legal = JSON.parse(fs.readFileSync(path.join(ROOT, "src/legal/legal.json"), "utf8"));
const legalEn = { ...legal, ...JSON.parse(fs.readFileSync(path.join(ROOT, "src/legal/legal.en.json"), "utf8")) };

// 言葉ごとの、ページの決まった文
const WORDS = {
  ja: {
    file: (doc) => `${doc}.html`,
    names: { terms: "利用規約", privacy: "プライバシーポリシー" },
    updated: "Noroshi（のろし） · 最終更新：",
    contact: "連絡先：",
    open: "Noroshi を開く",
    other: "English",
    src: "src/legal/legal.json",
  },
  en: {
    file: (doc) => `${doc}-en.html`,
    names: { terms: "Terms of Use", privacy: "Privacy Policy" },
    updated: "Noroshi · Last updated: ",
    contact: "Contact: ",
    open: "Open Noroshi",
    other: "日本語",
    src: "src/legal/legal.en.json",
  },
};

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

function page(doc, lang = "ja") {
  const data = lang === "en" ? legalEn : legal;
  const w = WORDS[lang];
  const text = data[doc];
  const otherDoc = doc === "terms" ? "privacy" : "terms";
  const otherLang = lang === "en" ? "ja" : "en";
  const sections = text.sections
    .map((s) => `<section>\n<h2>${esc(s.h)}</h2>\n${s.p.map((p) => `<p>${esc(p)}</p>`).join("\n")}\n</section>`)
    .join("\n");
  const contact = data.contact ? `<p>${w.contact}${esc(data.contact)}</p>\n` : "";
  return `<!doctype html>
<!-- scripts/make-legal-pages.mjs が ${w.src} から作ったもの。直接直さない -->
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(text.title)} — Noroshi</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${esc(text.title)}</h1>
<p class="updated">${w.updated}${esc(data.updated)}</p>
<p>${esc(text.lead)}</p>
${sections}
${contact}<nav><a href="/${w.file(otherDoc)}">${w.names[otherDoc]}</a><a href="/${WORDS[otherLang].file(doc)}">${w.other}</a><a href="/">${w.open}</a></nav>
</main>
</body>
</html>
`;
}

const check = process.argv.includes("--check");
let stale = 0;
for (const lang of ["ja", "en"]) {
  for (const doc of ["terms", "privacy"]) {
    const name = WORDS[lang].file(doc);
    const file = path.join(ROOT, "public", name);
    const html = page(doc, lang);
    if (check) {
      const now = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      if (now !== html) {
        console.error(`public/${name} が ${WORDS[lang].src} と合っていません。node scripts/make-legal-pages.mjs で作り直してください`);
        stale += 1;
      }
    } else {
      fs.writeFileSync(file, html);
      console.log(`public/${name} を書き出しました`);
    }
  }
}
if (stale) process.exit(1);
