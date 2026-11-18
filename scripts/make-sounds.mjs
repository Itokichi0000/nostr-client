// 効果音（短い合成音）を作る。やわらかい見た目に合わせた、丸い「ぽこっ」「きらきら」「ぽん・ぽん」
//   node scripts/make-sounds.mjs  → assets/sounds/*.wav
// ふだん鳴らすのは 3 つだけ：送った（send）・Zap（zap）・通知（alert）。タブの切り替え・いいねは触覚だけ（lib/feedback.ts）。
// 演出レイヤー（components/fx）の音：コイン（coin）・煙（puff）・火（crackle）・紙吹雪（pop）。遊び機能の演出が呼んだときだけ鳴る。
// タイプライター音（遊び機能 typeSound）：打鍵（key）・送るときのベル（ding）。
// 起動音（遊び機能 bootSound）：チャイム（bootChime）・のろし（bootSmoke）・鐘（bootBell）。
// どれも数式から作る合成音で、外の音源は使っていない（docs/credits.md）
import { writeFileSync } from "node:fs";

const RATE = 44100;

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), i * 2));
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/**
 * 丸い音を 1 つ（サイン波に、少しだけ 2 倍の音を混ぜる）。立ち上がりは短く、あとはすっと消える（指数で減る）。
 * from → to へ音の高さをすべらせると、水の泡のような「ぽこっ」になる
 */
function tone({ from, to = from, ms, at = 0, decay = ms / 4, volume = 0.5, bright = 0.12 }) {
  return { from, to, n: Math.floor((RATE * ms) / 1000), start: Math.floor((RATE * at) / 1000), decay: (RATE * decay) / 1000, volume, bright };
}

function render(tones, totalMs) {
  const out = new Float64Array(Math.floor((RATE * totalMs) / 1000));
  for (const t of tones) {
    let phase = 0;
    const attack = RATE * 0.004;
    for (let i = 0; i < t.n && t.start + i < out.length; i++) {
      // 高さは始めに大きく動き、あとは落ち着く
      const k = 1 - Math.exp((-4 * i) / t.n);
      const freq = t.from + (t.to - t.from) * k;
      phase += (2 * Math.PI * freq) / RATE;
      const env = Math.min(1, i / attack) * Math.exp(-i / t.decay) * Math.min(1, (t.n - i) / (RATE * 0.006));
      out[t.start + i] += (Math.sin(phase) + t.bright * Math.sin(2 * phase)) * env * t.volume;
    }
  }
  // 終わりの 8ms は絞ってプチ音を防ぐ
  const tail = RATE * 0.008;
  for (let i = 0; i < tail; i++) out[out.length - 1 - i] *= i / tail;
  return Array.from(out);
}

/** 種から決まる乱数（作り直しても同じ音になるように） */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 雑音のかたまり（息・火の「ぱちっ」）。soft が大きいほどこもった音（低い音だけ残す）。
 * 立ち上がり（attackMs）のあと、すっと消える
 */
function burst(out, { at = 0, ms, decay = ms / 3, volume = 0.3, soft = 0.9, attackMs = 3, seed = 1 }) {
  const rand = seeded(seed);
  const start = Math.floor((RATE * at) / 1000);
  const n = Math.floor((RATE * ms) / 1000);
  const attack = (RATE * attackMs) / 1000;
  const d = (RATE * decay) / 1000;
  let low = 0;
  for (let i = 0; i < n && start + i < out.length; i++) {
    low = low * soft + (rand() * 2 - 1) * (1 - soft);
    const env = Math.min(1, i / attack) * Math.exp(-i / d);
    out[start + i] += (low / (1 - soft) / 6) * env * volume;
  }
  return out;
}

/** 音の列に、雑音のかたまりを重ねる */
function withBursts(samples, bursts) {
  const out = Float64Array.from(samples);
  for (const b of bursts) burst(out, b);
  const tail = RATE * 0.008;
  for (let i = 0; i < tail; i++) out[out.length - 1 - i] *= i / tail;
  return Array.from(out);
}

const sounds = {
  // 送った：下から上へすべる、短い泡の「ぽこっ」
  send: render([tone({ from: 420, to: 860, ms: 120, decay: 34, volume: 0.55, bright: 0.18 })], 130),
  // Zap：上っていく 4 つの鈴の「きらきらっ」（最後だけ長く残す）
  zap: render(
    [
      tone({ from: 1047, ms: 140, at: 0, decay: 40, volume: 0.32 }),
      tone({ from: 1319, ms: 140, at: 55, decay: 40, volume: 0.32 }),
      tone({ from: 1568, ms: 150, at: 110, decay: 45, volume: 0.32 }),
      tone({ from: 2093, ms: 260, at: 165, decay: 85, volume: 0.36, bright: 0.2 }),
    ],
    440,
  ),
  // 通知：木琴のような「ぽん・ぽん」
  alert: render(
    [
      tone({ from: 880, ms: 160, at: 0, decay: 45, volume: 0.45, bright: 0.25 }),
      tone({ from: 1175, ms: 220, at: 110, decay: 60, volume: 0.45, bright: 0.25 }),
    ],
    340,
  ),
  // コイン：高い 2 つの「ちゃりん」
  coin: render(
    [
      tone({ from: 1976, ms: 90, at: 0, decay: 26, volume: 0.3, bright: 0.3 }),
      tone({ from: 2637, ms: 300, at: 70, decay: 95, volume: 0.34, bright: 0.3 }),
    ],
    380,
  ),
  // 煙：こもった息の「ふわっ」
  puff: withBursts(render([tone({ from: 220, to: 150, ms: 260, decay: 90, volume: 0.12, bright: 0 })], 320), [{ ms: 300, decay: 110, volume: 0.36, soft: 0.985, attackMs: 40, seed: 7 }]),
  // 火：小さな「ぱち・ぱちっ」
  crackle: withBursts(render([], 300), [
    { at: 0, ms: 30, decay: 6, volume: 1.3, soft: 0.5, attackMs: 0.5, seed: 11 },
    { at: 85, ms: 24, decay: 5, volume: 0.95, soft: 0.4, attackMs: 0.5, seed: 12 },
    { at: 150, ms: 40, decay: 9, volume: 1.4, soft: 0.6, attackMs: 0.5, seed: 13 },
    { at: 0, ms: 280, decay: 120, volume: 0.25, soft: 0.97, attackMs: 20, seed: 14 },
  ]),
  // 紙吹雪：はじける「ぽんっ」
  pop: withBursts(render([tone({ from: 760, to: 240, ms: 150, decay: 38, volume: 0.5, bright: 0.1 })], 200), [{ ms: 60, decay: 14, volume: 0.35, soft: 0.6, attackMs: 0.5, seed: 21 }]),
  // タイプライター（遊び機能 typeSound）：打鍵の小さな「カチッ」と、送るときのベルの「チーン」
  key: withBursts(render([tone({ from: 520, to: 180, ms: 38, decay: 9, volume: 0.22, bright: 0.3 })], 55), [{ ms: 22, decay: 4, volume: 0.7, soft: 0.35, attackMs: 0.3, seed: 31 }]),
  ding: render(
    [
      tone({ from: 2093, ms: 620, decay: 190, volume: 0.34, bright: 0.28 }),
      tone({ from: 4186, ms: 300, decay: 70, volume: 0.1, bright: 0 }),
    ],
    660,
  ),
  // 起動音（遊び機能 bootSound）：開いたときの短い音。チャイム（上っていく 3 つの音）・のろし（ふわっと上がる煙と低い音）・鐘（遠くの 2 つの鐘）
  bootChime: render(
    [
      tone({ from: 784, ms: 180, at: 0, decay: 60, volume: 0.3, bright: 0.15 }),
      tone({ from: 988, ms: 180, at: 90, decay: 60, volume: 0.3, bright: 0.15 }),
      tone({ from: 1175, ms: 420, at: 180, decay: 150, volume: 0.34, bright: 0.18 }),
    ],
    640,
  ),
  bootSmoke: withBursts(render([tone({ from: 260, to: 520, ms: 520, decay: 200, volume: 0.22, bright: 0.05 })], 600), [{ ms: 520, decay: 200, volume: 0.3, soft: 0.99, attackMs: 120, seed: 41 }]),
  bootBell: render(
    [
      tone({ from: 659, ms: 700, at: 0, decay: 240, volume: 0.28, bright: 0.32 }),
      tone({ from: 988, ms: 760, at: 260, decay: 260, volume: 0.24, bright: 0.32 }),
    ],
    1060,
  ),
};

for (const [name, samples] of Object.entries(sounds)) {
  writeFileSync(new URL(`../assets/sounds/${name}.wav`, import.meta.url), wav(samples));
}
console.log("wrote", Object.keys(sounds).join(", "));
