// お笑いのスタンプの絵（SVG、160 四方）：座布団一枚（:noroshi_zabuton:）・ハリセン（:noroshi_harisen:）。render-comic.mjs が PNG にする
// 文字の書体は render-comic.mjs が読み込む M PLUS Rounded 1c Black（OFL）
const INK = "#1b1020";

/** 縁どりつきの太い文字（濃い外の線・白い縁・色の文字） */
function outlined(text, { x, y, size, color, length }) {
  const fit = length ? `textLength="${length}" lengthAdjust="spacingAndGlyphs"` : "";
  const common = `x="${x}" y="${y}" text-anchor="middle" font-size="${size}" font-family="Moji" ${fit}`;
  return `
    <text ${common} fill="none" stroke="${INK}" stroke-width="16" stroke-linejoin="round">${text}</text>
    <text ${common} fill="none" stroke="#fff" stroke-width="8" stroke-linejoin="round">${text}</text>
    <text ${common} fill="${color}">${text}</text>`;
}

/** 座布団：ななめから見た紫の座布団（四すみに金の房、まんなかに綴じ糸）と「一枚！」 */
function zabuton() {
  // 上の面（ひし形）と、厚み
  const top = "M80 66 L146 98 L80 130 L14 98 Z";
  const side = "M14 98 L14 110 L80 142 L146 110 L146 98 L80 130 Z";
  const tassel = (x, y) =>
    `<g transform="translate(${x} ${y})"><circle r="6" fill="#f2b84b" stroke="${INK}" stroke-width="3"/><path d="M-3 4 L-5 13 M0 5 L0 14 M3 4 L5 13" stroke="#f2b84b" stroke-width="3" stroke-linecap="round"/></g>`;
  return `
    <path d="${side}" fill="#4a1f80" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
    <path d="${top}" fill="#7d3fc4" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
    <path d="M80 74 L132 98 L80 122 L28 98 Z" fill="none" stroke="#a978e8" stroke-width="3" stroke-dasharray="6 5" stroke-linejoin="round"/>
    <path d="M73 98 h14 M80 91 v14" stroke="#f2b84b" stroke-width="4" stroke-linecap="round"/>
    ${tassel(14, 100)}${tassel(146, 100)}${tassel(80, 134)}${tassel(80, 66)}
    <path d="M28 34 l-8 -6 M136 30 l8 -7 M22 58 l-10 0 M140 56 l10 0" stroke="#f2b84b" stroke-width="4" stroke-linecap="round"/>
    ${outlined("一枚！", { x: 80, y: 56, size: 48, color: "#e8413c", length: 116 })}`;
}

/** ハリセン：蛇腹に折った白い紙の扇と、赤いテープを巻いた持ち手。下に「なんでやねん」 */
function harisen() {
  const cx = 34;
  const cy = 106;
  const r = 82;
  const from = -98;
  const to = -14;
  const n = 9;
  const pt = (deg, rr = r) => {
    const a = (deg * Math.PI) / 180;
    return `${(cx + Math.cos(a) * rr).toFixed(1)} ${(cy + Math.sin(a) * rr).toFixed(1)}`;
  };
  let folds = "";
  for (let i = 0; i < n; i++) {
    const a0 = from + ((to - from) * i) / n;
    const a1 = from + ((to - from) * (i + 1)) / n;
    folds += `<path d="M${cx} ${cy} L${pt(a0)} L${pt(a1)} Z" fill="${i % 2 ? "#ebe4f5" : "#ffffff"}" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>`;
  }
  // 扇のふちの外の、勢いの線
  const swish = [-80, -58, -36]
    .map((d) => `<path d="M${pt(d - 4, r + 10)} L${pt(d + 4, r + 20)}" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`)
    .join("");
  return `
    ${folds}
    <path d="M${cx} ${cy} L${pt(from)} A${r} ${r} 0 0 1 ${pt(to)} Z" fill="none" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
    ${swish}
    <g transform="rotate(42 ${cx} ${cy})">
      <rect x="${cx - 8}" y="${cy - 6}" width="16" height="34" rx="5" fill="#e8413c" stroke="${INK}" stroke-width="4"/>
      <path d="M${cx - 7} ${cy + 6} h14 M${cx - 7} ${cy + 16} h14" stroke="#fff" stroke-width="3"/>
    </g>
    ${outlined("なんでやねん", { x: 86, y: 146, size: 34, color: "#ff6a1a", length: 140 })}`;
}

export const COMIC = [
  { id: "zabuton", label: "座布団一枚", svg: zabuton },
  { id: "harisen", label: "なんでやねん", svg: harisen },
];
