// 効果音（短い合成音）を作る。やわらかい見た目に合わせた、丸い「ぽこっ」「きらきら」「ぽん・ぽん」
//   node scripts/make-sounds.mjs  → assets/sounds/*.wav
// 鳴らすのは 3 つだけ：送った（send）・Zap（zap）・通知（alert）。タブの切り替え・いいねは触覚だけ（lib/feedback.ts）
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
};

for (const [name, samples] of Object.entries(sounds)) {
  writeFileSync(new URL(`../assets/sounds/${name}.wav`, import.meta.url), wav(samples));
}
console.log("wrote", Object.keys(sounds).join(", "));
