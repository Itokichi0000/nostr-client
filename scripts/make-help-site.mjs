// Noroshi の使い方の解説サイト（nsite として Nostr に置く静的なページ）を、アプリの中と同じ文（src/help/guide.json）から作る。
// 書き出す先は site/dist/help（index.html・icon.png）。いちばん上（site/dist）には紹介のページ（原本は site/intro/）を写す。上げるのは scripts/deploy-site.sh（nsyte で、自分の鍵で署名して Blossom とリレーに置く）
//
//   node scripts/make-help-site.mjs          書き出す
//   node scripts/make-help-site.mjs --check  書き出したものが guide.json と合っているかだけを見る（合っていなければ 1 で終わる）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "site/dist");
const OUT = path.join(DIST, "help");
const INTRO = path.join(ROOT, "site/intro");
const guide = JSON.parse(fs.readFileSync(path.join(ROOT, "src/help/guide.json"), "utf8"));

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// アイコンは src/components/icons/data.ts と同じ形。ページの中に置く（外のファイルを読まない）
const circle = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0`;
const ICONS = {
  flame: { d: "M12 2C17 7 19.5 11 19.5 15A7.5 7.5 0 0 1 4.5 15C4.5 11.5 6.5 9 8 7.5 8.5 10 10 11 11 11 10 7 11 4.5 12 2Z", fill: true },
  key: { d: `${circle(7.5, 15.5, 4.5)}M10.7 12.3L20 3M17 6l3 3M15 8l2 2` },
  pencil: { d: "M17 3l4 4L8 20H4v-4zM14 6l4 4" },
  story: { d: `${circle(12, 12, 9.5)}M12 8v8M8 12h8` },
  mail: { d: "M5 4.5h14A2.5 2.5 0 0 1 21.5 7v10a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 17V7A2.5 2.5 0 0 1 5 4.5zM3 7l9 6 9-6" },
  compass: { d: `${circle(12, 12, 9.5)}M16 8l-2 6-6 2 2-6z` },
};

const STYLE = `
:root{--page:#f1eef5;--panel:#fff;--fg:#2f2a3b;--sub:#8f899c;--accent:#ff7a2f;--deep:#d9541a;--soft:#fff0e6;--line:#ebe6f0}
@media (prefers-color-scheme:dark){:root{--page:#0f0c1c;--panel:#1b1729;--fg:#ece7f7;--sub:#8f88a8;--accent:#ff8a3d;--deep:#e0661f;--soft:#3f292c;--line:#2a2540}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--fg);font-family:"M PLUS Rounded 1c",-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;line-height:1.8}
.sky{background:linear-gradient(160deg,#ffb14a,#ff7a2f 45%,#ff5268);color:#fff;padding:56px 16px 72px;text-align:center;position:relative;overflow:hidden}
.sky:after{content:"";position:absolute;left:-10%;right:-10%;bottom:-60px;height:120px;background:var(--page);border-radius:50%}
.sky img{width:84px;height:84px;border-radius:22px;box-shadow:0 8px 24px rgba(0,0,0,.18)}
.sky h1{font-size:34px;margin:14px 0 6px;font-weight:800}
.sky p{max-width:560px;margin:0 auto;font-size:15px;opacity:.95}
.puff{position:absolute;border-radius:50%;background:rgba(255,255,255,.22)}
main{max-width:760px;margin:-28px auto 0;padding:0 16px 56px;position:relative}
.steps{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr))}
.step{background:var(--panel);border:1px solid var(--line);border-radius:20px;padding:18px}
.step .ic{width:52px;height:52px;border-radius:50%;display:flex;align-items:center;justify-content:center}
.step h2{font-size:18px;margin:12px 0 6px}
.step p,.faq p{margin:0;color:var(--sub);font-size:14.5px;overflow-wrap:anywhere}
h3{font-size:20px;margin:36px 4px 12px}
.faq{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:14px 18px;margin:10px 0}
.faq b{display:block;margin-bottom:4px}
.cta{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin:36px 0 8px}
.cta a{background:var(--accent);color:#fff;text-decoration:none;font-weight:800;padding:12px 22px;border-radius:24px 24px 24px 8px}
.cta a.ghost{background:var(--soft);color:var(--deep)}
footer{text-align:center;color:var(--sub);font-size:12.5px;padding:8px 16px 40px}
`;

function icon(name) {
  const { d, fill } = ICONS[name] ?? ICONS.flame;
  const paint = fill ? 'fill="#fff"' : 'fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"';
  return `<svg width="26" height="26" viewBox="0 0 24 24" ${paint} aria-hidden="true"><path d="${d}"/></svg>`;
}

function page() {
  const steps = guide.steps
    .map((s) => `<section class="step">\n<div class="ic" style="background:${esc(s.color)}">${icon(s.icon)}</div>\n<h2>${esc(s.title)}</h2>\n<p>${esc(s.body)}</p>\n</section>`)
    .join("\n");
  const faq = guide.faq.map((f) => `<div class="faq"><b>${esc(f.q)}</b><p>${esc(f.a)}</p></div>`).join("\n");
  return `<!doctype html>
<!-- scripts/make-help-site.mjs が src/help/guide.json から作ったもの。直接直さない -->
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(guide.title)}</title>
<meta name="description" content="${esc(guide.lead)}">
<meta property="og:title" content="${esc(guide.title)}">
<meta property="og:description" content="${esc(guide.lead)}">
<meta property="og:image" content="icon.png">
<meta name="theme-color" content="#ff7a2f">
<link rel="icon" href="icon.png">
<style>${STYLE}</style>
</head>
<body>
<header class="sky">
<span class="puff" style="width:120px;height:120px;left:6%;top:18%"></span>
<span class="puff" style="width:70px;height:70px;right:10%;top:12%"></span>
<span class="puff" style="width:46px;height:46px;right:22%;top:58%"></span>
<img src="icon.png" alt="">
<h1>${esc(guide.title)}</h1>
<p>${esc(guide.lead)}</p>
</header>
<main>
<div class="steps">
${steps}
</div>
<h3>よくある質問</h3>
${faq}
<div class="cta">
<a href="../">Noroshi のトップへ</a>
<a class="ghost" href="https://github.com/nostr-protocol/nips">Nostr のしくみ（NIPs）</a>
<a class="ghost" href="https://nostr.how/">Nostr とは</a>
</div>
</main>
<footer>Noroshi — 狼煙のように、リレーが投稿を丘から丘へ運びます。このページは Nostr（nsite）に置かれています。</footer>
</body>
</html>
`;
}

const files = { "index.html": page() };
const icon192 = fs.readFileSync(path.join(ROOT, "assets/icon/icon-192.png"));

if (process.argv.includes("--check")) {
  let ok = fs.existsSync(path.join(OUT, "icon.png"));
  for (const [name, text] of Object.entries(files)) {
    const p = path.join(OUT, name);
    if (!fs.existsSync(p) || fs.readFileSync(p, "utf8") !== text) ok = false;
  }
  for (const name of fs.readdirSync(INTRO, { recursive: true })) {
    const src = path.join(INTRO, name);
    if (fs.statSync(src).isDirectory()) continue;
    const dst = path.join(DIST, name);
    if (!fs.existsSync(dst) || !fs.readFileSync(dst).equals(fs.readFileSync(src))) ok = false;
  }
  if (!ok) {
    console.error("site/dist が site/intro・ src/help/guide.json と合っていません。node scripts/make-help-site.mjs で作り直してください");
    process.exit(1);
  }
  console.log("site/dist は site/intro・guide.json と合っています");
} else {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(OUT, name), text);
  fs.writeFileSync(path.join(OUT, "icon.png"), icon192);
  fs.cpSync(INTRO, DIST, { recursive: true });
  console.log(`書き出しました：${path.relative(ROOT, DIST)}/（紹介のページ）と ${path.relative(ROOT, OUT)}/（${Object.keys(files).join("・")}・icon.png）`);
}
