// 効果音（短い合成音）を作る。サイトと同じ系統の矩形波のビープとクリック
//   node scripts/make-sounds.mjs  → assets/sounds/*.wav
import { writeFileSync } from "node:fs";

const RATE = 22050;

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.max(-1, Math.min(1, s)) * 32767 * 0.5, i * 2));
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

/** 矩形波の音を順に鳴らす。notes: [周波数Hz, 長さms] */
function square(notes, volume = 0.6) {
  const out = [];
  for (const [freq, ms] of notes) {
    const n = Math.floor((RATE * ms) / 1000);
    for (let i = 0; i < n; i++) {
      const env = Math.min(1, (n - i) / (RATE * 0.004)); // 末尾だけ短く絞ってプチ音を防ぐ
      out.push(freq === 0 ? 0 : (Math.sin((2 * Math.PI * freq * i) / RATE) >= 0 ? 1 : -1) * volume * env);
    }
  }
  return out;
}

const sounds = {
  click: square([[1800, 12]], 0.35),
  beep: square([[880, 70]]),
  send: square([[660, 50], [0, 15], [990, 70]]),
  zap: square([[523, 45], [659, 45], [784, 45], [1047, 110]]),
  alert: square([[988, 60], [0, 30], [988, 60]]),
};

for (const [name, samples] of Object.entries(sounds)) {
  writeFileSync(new URL(`../assets/sounds/${name}.wav`, import.meta.url), wav(samples));
}
console.log("wrote", Object.keys(sounds).join(", "));
