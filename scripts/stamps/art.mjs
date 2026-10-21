// のろしスタンプの絵（SVG）と、デザインの見本づくりに使った部品。render.mjs から使う
// モックアップ共通部品：フォント、アイコン、スタンプ、アバター、ステータスバー
const F = new URL("./fonts/", import.meta.url).href;

export const fontCss = `
@font-face{font-family:Rounded;font-weight:500;src:url(${F}MPLUSRounded1c_500Medium.ttf)}
@font-face{font-family:Rounded;font-weight:800;src:url(${F}MPLUSRounded1c_800ExtraBold.ttf)}
@font-face{font-family:Noto;font-weight:400;src:url(${F}NotoSansJP_400Regular.ttf)}
@font-face{font-family:Noto;font-weight:700;src:url(${F}NotoSansJP_700Bold.ttf)}
*{box-sizing:border-box}
body{margin:0;-webkit-font-smoothing:antialiased}
.phone{width:390px;height:844px;overflow:hidden;position:relative;font-family:Noto,sans-serif}
.round{font-family:Rounded,Noto,sans-serif}
svg.i{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
`;

// feather 風の線アイコン（MIT の feather icons の形を参考に手で書いたもの）
const ICON = {
  home: '<path d="M3 10l9-7 9 7v10a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  mail: '<rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="M3 7l9 6 9-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  reply: '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.5 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.2A8.4 8.4 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8z"/>',
  repost: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  zap: '<path d="M13 2L4 14h8l-1 8 9-12h-8l1-8z"/>',
  share: '<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  smile: '<circle cx="12" cy="12" r="9.5"/><path d="M8 14.5s1.5 2 4 2 4-2 4-2"/><path d="M9 9.5h.01M15 9.5h.01"/>',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
  send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  globe: '<circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19"/><path d="M12 2.5a14.5 14.5 0 0 1 0 19 14.5 14.5 0 0 1 0-19z"/>',
  eye: '<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
};
export const icon = (name, size = 20, extra = "") =>
  `<svg class="i" viewBox="0 0 24 24" style="width:${size}px;height:${size}px;${extra}">${ICON[name]}</svg>`;

// ─── のろしスタンプ（けむりの「もくもく」と、炎の「ひのこ」） ───
const INK = "#2a1550";
const PUFF = "#fbf7ff";
const CHEEK = "#ff9bb3";
const puffBody = (dy = 0) => {
  const c = [
    [50, 60 + dy, 28],
    [29, 52 + dy, 18],
    [71, 52 + dy, 18],
    [50, 36 + dy, 21],
    [35, 70 + dy, 14],
    [65, 70 + dy, 14],
  ];
  return (
    c.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r + 3.5}" fill="${INK}"/>`).join("") +
    c.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${PUFF}"/>`).join("")
  );
};
const cheeks = (dy = 0) =>
  `<ellipse cx="34" cy="${62 + dy}" rx="5" ry="3" fill="${CHEEK}" opacity=".7"/><ellipse cx="66" cy="${62 + dy}" rx="5" ry="3" fill="${CHEEK}" opacity=".7"/>`;
const eyes = (dy = 0) =>
  `<ellipse cx="42" cy="${55 + dy}" rx="3.2" ry="4.2" fill="${INK}"/><ellipse cx="58" cy="${55 + dy}" rx="3.2" ry="4.2" fill="${INK}"/><circle cx="43" cy="${53.5 + dy}" r="1.1" fill="#fff"/><circle cx="59" cy="${53.5 + dy}" r="1.1" fill="#fff"/>`;
const happyEyes = (dy = 0) =>
  `<path d="M38 ${56 + dy}q4-5 8 0M54 ${56 + dy}q4-5 8 0" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>`;
const flame = (x, y, s = 1) =>
  `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 -22 C12 -8 14 4 0 12 C-14 4 -12 -8 0 -22Z" fill="#ff8a3d" stroke="${INK}" stroke-width="3"/><path d="M0 -6 C6 0 6 6 0 9 C-6 6 -6 0 0 -6Z" fill="#ffd166"/></g>`;

const STAMP_ART = {
  iine:
    puffBody() +
    eyes() +
    cheeks() +
    `<path d="M44 64q6 6 12 0" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>` +
    flame(50, 14, 0.75),
  wakaru:
    puffBody(4) +
    happyEyes(4) +
    cheeks(4) +
    `<path d="M45 69q5 4 10 0" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M14 30l6 6M86 30l-6 6M50 6v8" stroke="#ffb35c" stroke-width="4" stroke-linecap="round"/>`,
  kusa:
    puffBody() +
    happyEyes() +
    `<path d="M41 63h18q-2 11-9 11t-9-11z" fill="${INK}"/><path d="M45 69q5 4 10 0" fill="#ff8aa0"/>` +
    `<path d="M14 98l4-22 5 22M22 98l7-26 3 26M70 98l5-24 4 24M79 98l6-20 2 20" fill="#52c46b" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
  otsu:
    puffBody(2) +
    `<path d="M38 58h8M54 58h8" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
    cheeks(2) +
    `<path d="M46 68q4-3 8 0" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M24 22q4-8 0-14M50 14q4-8 0-14M76 22q4-8 0-14" stroke="#c7b8ef" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M73 44q3 6 0 9" stroke="#7cc6ff" stroke-width="4" fill="none" stroke-linecap="round"/>`,
  zap:
    puffBody() +
    eyes() +
    cheeks() +
    `<path d="M45 64q5 5 10 0" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M82 30L66 58h12l-6 26 18-32H78l8-22z" fill="#ffd166" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
  miteru:
    puffBody(18) +
    `<ellipse cx="41" cy="62" rx="6.5" ry="8" fill="#fff" stroke="${INK}" stroke-width="3"/><ellipse cx="59" cy="62" rx="6.5" ry="8" fill="#fff" stroke="${INK}" stroke-width="3"/><circle cx="43" cy="64" r="3.4" fill="${INK}"/><circle cx="61" cy="64" r="3.4" fill="${INK}"/>` +
    `<rect x="2" y="74" width="96" height="24" rx="8" fill="#3b1d6e" stroke="${INK}" stroke-width="3.5"/><path d="M24 74v24M50 74v24M76 74v24" stroke="${INK}" stroke-width="2" opacity=".5"/>`,
  azasu:
    `<g transform="rotate(-14 50 60)">${puffBody(2)}${happyEyes(2)}${cheeks(2)}<path d="M45 68q5 4 10 0" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/></g>` +
    `<path d="M84 18l3 7 7 3-7 3-3 7-3-7-7-3 7-3zM14 30l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="#ffd166" stroke="${INK}" stroke-width="2"/>`,
  atsui:
    `<path d="M50 6 C80 34 86 62 72 82 C64 94 36 94 28 82 C14 62 20 34 50 6Z" fill="#ff8a3d" stroke="${INK}" stroke-width="3.5"/>` +
    `<path d="M50 40 C64 54 66 70 56 80 C52 84 48 84 44 80 C34 70 36 54 50 40Z" fill="#ffd166"/>` +
    `<path d="M40 60l6 4M60 60l-6 4" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/><path d="M44 72q6 5 12 0" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
};
export const STAMPS = [
  { id: "iine", label: "いいね" },
  { id: "wakaru", label: "わかる" },
  { id: "kusa", label: "草" },
  { id: "atsui", label: "アツい" },
  { id: "zap", label: "ZAP" },
  { id: "azasu", label: "あざす" },
  { id: "otsu", label: "おつ" },
  { id: "miteru", label: "みてる" },
];
export const stampLabel = (id) => STAMPS.find((s) => s.id === id)?.label ?? id;

/** スタンプの絵。withLabel なら LINE スタンプのように文字を重ねる */
export function stamp(id, size = 64, { withLabel = false, rotate = 0 } = {}) {
  const label = stampLabel(id);
  const text = withLabel
    ? `<text x="50" y="97" text-anchor="middle" font-family="Rounded" font-weight="800" font-size="${label.length > 3 ? 17 : 20}" fill="#ff6a2b" stroke="#fff" stroke-width="5" paint-order="stroke" stroke-linejoin="round">${label}</text>`
    : "";
  const art = withLabel ? `<g transform="translate(9 -2) scale(.82)">${STAMP_ART[id]}</g>` : STAMP_ART[id];
  return `<svg viewBox="0 0 100 100" width="${size}" height="${size}" style="flex:none;overflow:visible;transform:rotate(${rotate}deg)">${art}${text}</svg>`;
}

// ─── アバター（実在の人の写真の代わりに、色の円と頭文字） ───
const AV = {
  mika: ["#ff9a8b", "#ff6a88", "み"],
  tom: ["#7f7fd5", "#86a8e7", "と"],
  taro: ["#43cea2", "#185a9d", "太"],
  satoko: ["#f6d365", "#fda085", "サ"],
  me: ["#5a2a9e", "#2a1550", "ま"],
  ken: ["#c471f5", "#fa71cd", "K"],
};
export function avatar(who, size = 40, ring = "") {
  const [a, b, ch] = AV[who];
  return `<div style="width:${size}px;height:${size}px;border-radius:50%;flex:none;background:linear-gradient(135deg,${a},${b});display:flex;align-items:center;justify-content:center;color:#fff;font-family:Rounded;font-weight:800;font-size:${Math.round(size * 0.42)}px;${ring}">${ch}</div>`;
}

// 投稿に添える写真の代わりの絵（夕焼けの山）
export const photo = (h = 190, radius = 14) => `<svg viewBox="0 0 400 220" preserveAspectRatio="xMidYMid slice" style="display:block;width:100%;height:${h}px;border-radius:${radius}px">
<defs><linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9a5a"/><stop offset=".55" stop-color="#ffcf8a"/><stop offset="1" stop-color="#ffe9c4"/></linearGradient></defs>
<rect width="400" height="220" fill="url(#sk)"/><circle cx="290" cy="120" r="34" fill="#fff4d6"/>
<path d="M0 150 L80 95 L140 135 L210 80 L300 150 L400 110 V220 H0Z" fill="#8a4f7d"/>
<path d="M0 180 L100 140 L190 175 L280 130 L400 175 V220 H0Z" fill="#4b2c5e"/></svg>`;

/** iPhone のステータスバー（時刻・電波・電池） */
export const statusBar = (color) => `<div style="height:47px;display:flex;align-items:flex-end;justify-content:space-between;padding:0 30px 8px 36px;color:${color};font-family:Noto;font-weight:700;font-size:16px">
<span>9:41</span><span style="display:flex;gap:6px;align-items:center">
<svg width="18" height="12" viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1" fill="currentColor"/><rect x="5" y="5" width="3" height="7" rx="1" fill="currentColor"/><rect x="10" y="2.5" width="3" height="9.5" rx="1" fill="currentColor"/><rect x="15" y="0" width="3" height="12" rx="1" fill="currentColor"/></svg>
<svg width="26" height="12" viewBox="0 0 26 12"><rect x=".5" y=".5" width="22" height="11" rx="3" fill="none" stroke="currentColor" opacity=".5"/><rect x="2" y="2" width="17" height="8" rx="2" fill="currentColor"/><rect x="24" y="4" width="2" height="4" rx="1" fill="currentColor" opacity=".5"/></svg></span></div>`;

export const homeIndicator = (color) =>
  `<div style="position:absolute;bottom:8px;left:50%;transform:translateX(-50%);width:134px;height:5px;border-radius:3px;background:${color}"></div>`;

/** Noroshi のロゴ（小さなアイコン＋文字） */
export const logo = (color, size = 22) => `<span style="display:inline-flex;align-items:center;gap:7px">
<svg viewBox="0 0 512 512" width="${size + 4}" height="${size + 4}"><defs><linearGradient id="lg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a1550"/><stop offset="1" stop-color="#5a2a9e"/></linearGradient></defs><rect width="512" height="512" rx="120" fill="url(#lg)"/><path d="M-50 520 L-20 420 Q150 330 310 440 Q400 490 560 470 V560Z" fill="#1a0c33"/><circle cx="158" cy="298" r="34" fill="#f3ecff"/><circle cx="185" cy="225" r="44" fill="#f3ecff" opacity=".9"/><circle cx="170" cy="145" r="52" fill="#f3ecff" opacity=".7"/><path d="M152 322 C178 350 180 372 152 388 C124 372 126 350 152 322Z" fill="#ff8a3d"/></svg>
<span class="round" style="font-weight:800;font-size:${size}px;color:${color};letter-spacing:.02em">Noroshi</span></span>`;

export const page = (body, bg = "#000") =>
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>${fontCss}</style></head><body style="background:${bg}">${body}</body></html>`;
