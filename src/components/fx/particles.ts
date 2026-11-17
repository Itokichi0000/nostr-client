// 演出の粒の動きを決める計算（煙・火・紙吹雪・絵文字の雨・コイン）。画面の部品を持たない（tests/unit/particles.test.ts）。
// 1 つの粒は「はじめの位置 → 途中（via、あれば）→ 終わりの位置」をまっすぐ動くだけ。描くのは FxLayer（iPhone・Android は
// React Native の Animated、Web はブラウザの Web Animations）。どちらも transform と opacity しか動かさない

export type FxKind = "smoke" | "fire" | "confetti" | "emojiRain" | "coins" | "pigeon";

export const FX_KINDS: FxKind[] = ["smoke", "fire", "confetti", "emojiRain", "coins", "pigeon"];

/** 強さ（1：ひかえめ、2：ふつう、3：大きく） */
export type FxStrength = 1 | 2 | 3;

export type Particle = {
  key: number;
  /** 形：丸・四角（紙吹雪）・煙のかたまり・コイン・絵文字 */
  shape: "dot" | "rect" | "puff" | "coin" | "glyph";
  glyph?: string;
  color?: string;
  size: number;
  /** はじめの位置（層の左上から。粒の真ん中） */
  x: number;
  y: number;
  /** 終わりまでに動く量 */
  dx: number;
  dy: number;
  /** 途中で通るところ（動きはじめから at（0〜1）のとき）。弧を描くもの（コイン）に使う */
  via?: { dx: number; dy: number; at: number };
  /** 終わりまでに回る角度（度） */
  rot: number;
  scaleFrom: number;
  scaleTo: number;
  /** 動きはじめるまでの待ち（ms） */
  delay: number;
  /** 動く長さ（ms） */
  ms: number;
  /** いちばん濃いときの濃さ */
  peak: number;
  /** 出てくる長さ・消えはじめるところ（動く長さに対する割合 0〜1） */
  fadeIn: number;
  fadeOut: number;
};

export type FxSpec = {
  kind: FxKind;
  /** 層の大きさ */
  width: number;
  height: number;
  /** もとの場所（煙・火・コインが出るところ。省くと下の真ん中） */
  at?: { x: number; y: number };
  strength?: FxStrength;
  /** 絵文字の雨で降らせる絵文字 */
  emoji?: string[];
  seed: number;
};

/** 1 回の演出の粒の数の上限（これより多く頼んでも、ここで切る） */
export const MAX_PARTICLES = 36;
/** 1 回の演出の長さの上限（ms） */
export const MAX_FX_MS = 3600;

const COUNTS: Record<FxKind, [number, number, number]> = {
  smoke: [6, 9, 12],
  fire: [10, 16, 22],
  confetti: [16, 24, 32],
  emojiRain: [8, 14, 20],
  coins: [6, 10, 14],
  // 伝書鳩（遊び機能 pigeon）：画面の端から鳩が飛んでくる
  pigeon: [1, 2, 3],
};

// 明るい地でも暗い地でも見える、中くらいの灰色
const SMOKE_COLORS = ["#a9a3ba", "#938da6", "#bdb8cc"];
const FIRE_COLORS = ["#ff7a2f", "#ffb02e", "#ff5268", "#ffd84d"];
const CONFETTI_COLORS = ["#ff3d8b", "#4dd6ff", "#ffd84d", "#7ce38b", "#a78bfa", "#ff7a2f"];
const DEFAULT_EMOJI = ["🎉"];
const PIGEON_EMOJI = ["🕊️"];

/** 種から決まる乱数（同じ種なら同じ並び。mulberry32） */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clampStrength = (s: unknown): FxStrength => (s === 1 || s === 3 ? s : 2);

/** 粒の並びと、全部が終わるまでの長さ（ms） */
export function makeParticles(spec: FxSpec): { particles: Particle[]; totalMs: number } {
  const width = Number.isFinite(spec.width) && spec.width > 0 ? spec.width : 390;
  const height = Number.isFinite(spec.height) && spec.height > 0 ? spec.height : 844;
  const strength = clampStrength(spec.strength);
  const rand = seededRandom(spec.seed);
  const between = (lo: number, hi: number) => lo + (hi - lo) * rand();
  const pick = <T>(list: T[]): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  const count = Math.min(MAX_PARTICLES, COUNTS[spec.kind][strength - 1]);
  const at = spec.at && Number.isFinite(spec.at.x) && Number.isFinite(spec.at.y) ? spec.at : { x: width / 2, y: height - 120 };
  const emoji = (spec.emoji ?? []).filter((e) => typeof e === "string" && e.length > 0 && e.length <= 16).slice(0, 8);
  const glyphs = emoji.length > 0 ? emoji : DEFAULT_EMOJI;
  const particles: Particle[] = [];

  for (let i = 0; i < count; i++) {
    let p: Particle;
    if (spec.kind === "smoke") {
      // 煙：下からふわっと立ちのぼって、広がりながら消える
      const ms = between(1500, 2300);
      p = { key: i, shape: "puff", color: pick(SMOKE_COLORS), size: between(26, 44), x: at.x + between(-14, 14), y: at.y, dx: between(-46, 46), dy: -between(130, 230) - strength * 30, rot: 0, scaleFrom: 0.5, scaleTo: between(1.6, 2.3), delay: i * between(70, 130), ms, peak: 0.6, fadeIn: 0.18, fadeOut: 0.45 };
    } else if (spec.kind === "fire") {
      // 火：小さな火の粉が、すばやく上がって消える
      const ms = between(620, 1100);
      p = { key: i, shape: "dot", color: pick(FIRE_COLORS), size: between(6, 13), x: at.x + between(-22, 22), y: at.y, dx: between(-34, 34), dy: -between(90, 190) - strength * 24, rot: 0, scaleFrom: 1, scaleTo: 0.25, delay: i * between(22, 48), ms, peak: 0.95, fadeIn: 0.08, fadeOut: 0.5 };
    } else if (spec.kind === "confetti") {
      // 紙吹雪：上から、くるくる回りながら落ちる
      const ms = between(1700, 2600);
      p = { key: i, shape: "rect", color: pick(CONFETTI_COLORS), size: between(7, 12), x: between(0, width), y: -20, dx: between(-70, 70), dy: height * between(0.55, 0.95), rot: between(-720, 720), scaleFrom: 1, scaleTo: 1, delay: between(0, 500), ms, peak: 1, fadeIn: 0.04, fadeOut: 0.8 };
    } else if (spec.kind === "emojiRain") {
      // 絵文字の雨：上から下まで、少しゆれながら降る
      const ms = between(1900, 3000);
      const size = between(22, 34);
      p = { key: i, shape: "glyph", glyph: glyphs[i % glyphs.length], size, x: between(size, width - size), y: -size, dx: between(-30, 30), dy: height + size * 2, rot: between(-40, 40), scaleFrom: 1, scaleTo: 1, delay: between(0, 600), ms, peak: 1, fadeIn: 0.05, fadeOut: 0.85 };
    } else if (spec.kind === "pigeon") {
      // 伝書鳩：画面の上のほうを、片方の端からもう片方の端へ、ふわっと弧を描いて飛ぶ（向きは乱数。続く鳩は少し遅れて少し下を）
      const ms = between(2300, 3000);
      const size = between(30, 38);
      const fromLeft = rand() < 0.5;
      const y = height * between(0.14, 0.24) + i * 34;
      const span = width + size * 2;
      p = { key: i, shape: "glyph", glyph: emoji.length > 0 ? glyphs[i % glyphs.length] : PIGEON_EMOJI[0], size, x: fromLeft ? -size : width + size, y, dx: fromLeft ? span : -span, dy: between(-30, 20), via: { dx: (fromLeft ? span : -span) * 0.5, dy: -between(26, 48), at: 0.5 }, rot: fromLeft ? between(-8, 4) : between(-4, 8), scaleFrom: 0.9, scaleTo: 1.05, delay: i * between(220, 340), ms, peak: 1, fadeIn: 0.08, fadeOut: 0.9 };
    } else {
      // コイン：もとの場所から跳ね上がって、弧を描いて落ちる
      const ms = between(900, 1400);
      const side = between(-1, 1);
      const up = between(110, 200) + strength * 26;
      p = { key: i, shape: "coin", color: "#f7b731", size: between(14, 20), x: at.x, y: at.y, dx: side * between(60, 150), dy: between(40, 120), via: { dx: side * between(26, 70), dy: -up, at: 0.42 }, rot: side * between(180, 540), scaleFrom: 0.7, scaleTo: 1, delay: i * between(28, 60), ms, peak: 1, fadeIn: 0.06, fadeOut: 0.78 };
    }
    particles.push(p);
  }
  const totalMs = Math.min(MAX_FX_MS, Math.ceil(particles.reduce((m, p) => Math.max(m, p.delay + p.ms), 0)));
  // 上限より長くなる粒は、上限で終わるように縮める
  for (const p of particles) if (p.delay + p.ms > totalMs) p.ms = Math.max(200, totalMs - p.delay);
  return { particles, totalMs };
}

/**
 * 1 つの粒の動きを、演出全体の進み（0〜1）に対する区切りにしたもの。iPhone・Android は 1 つの値で全部の粒を動かすので、
 * 粒ごとの待ちと長さを、全体の進みの中の区間にする。区切りの時刻は必ず増えていく（同じ値を並べない）
 */
export function particleTrack(p: Particle, totalMs: number): { input: number[]; x: number[]; y: number[]; opacity: number[]; scale: number[]; rot: number[] } {
  const total = Math.max(1, totalMs);
  const t0 = Math.min(0.98, p.delay / total);
  const t1 = Math.min(1, Math.max(t0 + 0.01, (p.delay + p.ms) / total));
  const span = t1 - t0;
  const at = (f: number) => t0 + span * f;
  // 進みの中の点：はじめ・出てきた・（途中）・消えはじめ・終わり
  const marks: { t: number; f: number }[] = [
    { t: at(0), f: 0 },
    { t: at(Math.max(0.01, p.fadeIn)), f: Math.max(0.01, p.fadeIn) },
  ];
  if (p.via) marks.push({ t: at(p.via.at), f: p.via.at });
  marks.push({ t: at(Math.min(0.99, Math.max(p.fadeIn + 0.02, p.fadeOut))), f: Math.min(0.99, Math.max(p.fadeIn + 0.02, p.fadeOut)) }, { t: t1, f: 1 });
  marks.sort((a, b) => a.t - b.t);
  const pos = (f: number): { x: number; y: number } => {
    if (!p.via) return { x: p.dx * f, y: p.dy * f };
    if (f <= p.via.at) {
      const k = f / p.via.at;
      return { x: p.via.dx * k, y: p.via.dy * k };
    }
    const k = (f - p.via.at) / (1 - p.via.at);
    return { x: p.via.dx + (p.dx - p.via.dx) * k, y: p.via.dy + (p.dy - p.via.dy) * k };
  };
  const fadeOutAt = Math.min(0.99, Math.max(p.fadeIn + 0.02, p.fadeOut));
  const alpha = (f: number) => (f <= 0 ? 0 : f < p.fadeIn ? (p.peak * f) / Math.max(0.01, p.fadeIn) : f <= fadeOutAt ? p.peak : (p.peak * (1 - f)) / (1 - fadeOutAt));
  const input: number[] = [];
  const x: number[] = [];
  const y: number[] = [];
  const opacity: number[] = [];
  const scale: number[] = [];
  const rot: number[] = [];
  const push = (t: number, f: number) => {
    // 同じ時刻・戻る時刻は並べない（Animated の interpolate は、増えていく区切りしか受け付けない）
    const last = input[input.length - 1];
    if (last !== undefined && t <= last + 1e-6) return;
    const q = pos(f);
    input.push(t);
    x.push(q.x);
    y.push(q.y);
    opacity.push(alpha(f));
    scale.push(p.scaleFrom + (p.scaleTo - p.scaleFrom) * f);
    rot.push(p.rot * f);
  };
  // 動きはじめる前は、はじめの位置で見えない
  if (marks[0].t > 1e-6) push(0, 0);
  for (const m of marks) push(m.t, m.f);
  // 終わったあとは、終わりの位置で見えない
  if (input[input.length - 1] < 1 - 1e-6) push(1, 1);
  return { input, x, y, opacity, scale, rot };
}
