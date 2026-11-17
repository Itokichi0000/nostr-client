// 演出の粒（src/components/fx/particles.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { FX_KINDS, makeParticles, MAX_FX_MS, MAX_PARTICLES, particleTrack, seededRandom } from "../../src/components/fx/particles";

test("同じ種なら同じ粒（決まった計算）、違う種なら違う粒", () => {
  const a = makeParticles({ kind: "confetti", width: 390, height: 844, seed: 7 });
  const b = makeParticles({ kind: "confetti", width: 390, height: 844, seed: 7 });
  const c = makeParticles({ kind: "confetti", width: 390, height: 844, seed: 8 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.particles[0], c.particles[0]);
});

test("seededRandom：0 以上 1 未満", () => {
  const r = seededRandom(123);
  for (let i = 0; i < 1000; i++) {
    const v = r();
    assert.ok(v >= 0 && v < 1);
  }
});

test("どの演出も、粒の数と長さが上限を超えない・値がこわれていない", () => {
  for (const kind of FX_KINDS)
    for (const strength of [1, 2, 3] as const)
      for (const seed of [1, 2, 99]) {
        const { particles, totalMs } = makeParticles({ kind, width: 390, height: 844, strength, seed, at: { x: 100, y: 500 }, emoji: ["🔥", "👏"] });
        assert.ok(particles.length > 0 && particles.length <= MAX_PARTICLES, `${kind} の粒の数 ${particles.length}`);
        assert.ok(totalMs > 0 && totalMs <= MAX_FX_MS, `${kind} の長さ ${totalMs}`);
        for (const p of particles) {
          for (const v of [p.x, p.y, p.dx, p.dy, p.rot, p.size, p.delay, p.ms, p.scaleFrom, p.scaleTo, p.peak]) assert.ok(Number.isFinite(v), `${kind} の粒に数でない値`);
          assert.ok(p.delay + p.ms <= totalMs + 1, `${kind} の粒が全体より長い`);
          assert.ok(p.fadeIn > 0 && p.fadeIn < p.fadeOut && p.fadeOut < 1);
        }
      }
});

test("強いほど粒が多い", () => {
  for (const kind of FX_KINDS) {
    const n = (strength: 1 | 2 | 3) => makeParticles({ kind, width: 390, height: 844, strength, seed: 1 }).particles.length;
    assert.ok(n(1) < n(2) && n(2) < n(3), kind);
  }
});

test("絵文字の雨：渡した絵文字を使う。おかしな値・長すぎるものは捨てて、なければ 🎉", () => {
  const rain = makeParticles({ kind: "emojiRain", width: 390, height: 844, seed: 3, emoji: ["🔥", "👏"] });
  assert.ok(rain.particles.every((p) => p.shape === "glyph" && (p.glyph === "🔥" || p.glyph === "👏")));
  const bad = makeParticles({ kind: "emojiRain", width: 390, height: 844, seed: 3, emoji: ["", "x".repeat(50), 3 as unknown as string] });
  assert.ok(bad.particles.every((p) => p.glyph === "🎉"));
});

test("大きさがおかしいとき（0・NaN）も落ちない", () => {
  const { particles } = makeParticles({ kind: "smoke", width: Number.NaN, height: 0, seed: 1, at: { x: Number.NaN, y: 1 } });
  assert.ok(particles.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test("particleTrack：区切りは 0 から 1 まで、必ず増えていく（Animated の interpolate が受け付ける形）", () => {
  for (const kind of FX_KINDS) {
    const { particles, totalMs } = makeParticles({ kind, width: 390, height: 844, strength: 3, seed: 5 });
    for (const p of particles) {
      const tr = particleTrack(p, totalMs);
      assert.ok(tr.input.length >= 2);
      assert.equal(tr.input[0], 0);
      assert.ok(Math.abs(tr.input[tr.input.length - 1] - 1) < 1e-6, `${kind} の最後の区切りが 1 でない`);
      for (let i = 1; i < tr.input.length; i++) assert.ok(tr.input[i] > tr.input[i - 1], `${kind} の区切りが増えていない`);
      for (const list of [tr.x, tr.y, tr.opacity, tr.scale, tr.rot]) {
        assert.equal(list.length, tr.input.length);
        assert.ok(list.every((v) => Number.isFinite(v)));
      }
      // はじめと終わりは見えない
      assert.equal(tr.opacity[0], 0);
      assert.ok(tr.opacity[tr.opacity.length - 1] < 0.001);
      assert.ok(Math.max(...tr.opacity) <= p.peak + 1e-9);
    }
  }
});

test("particleTrack：コインは途中で上がってから落ちる（弧）", () => {
  const { particles, totalMs } = makeParticles({ kind: "coins", width: 390, height: 844, seed: 11 });
  const tr = particleTrack(particles[0], totalMs);
  assert.ok(Math.min(...tr.y) < 0, "上がっていない");
  assert.ok(tr.y[tr.y.length - 1] > Math.min(...tr.y), "落ちていない");
});

test("伝書鳩：鳩（🕊️）が画面の片方の端から、もう片方の端の外まで飛ぶ。強さで羽数が増える", () => {
  for (const seed of [1, 2, 3, 4]) {
    const { particles } = makeParticles({ kind: "pigeon", width: 390, height: 844, strength: 1, seed });
    assert.equal(particles.length, 1);
    const p = particles[0];
    assert.equal(p.glyph, "🕊️");
    const end = p.x + p.dx;
    // 画面の外から外へ（左から右、または右から左）
    assert.ok((p.x < 0 && end > 390) || (p.x > 390 && end < 0), `鳩が横切らない（${p.x} → ${end}）`);
    assert.ok(p.y > 0 && p.y < 844 / 2, "鳩が画面の上のほうを飛ばない");
  }
  assert.equal(makeParticles({ kind: "pigeon", width: 390, height: 844, strength: 3, seed: 1 }).particles.length, 3);
  // 絵文字を渡すと、それを飛ばす
  assert.equal(makeParticles({ kind: "pigeon", width: 390, height: 844, seed: 1, emoji: ["✉️"] }).particles[0].glyph, "✉️");
});
