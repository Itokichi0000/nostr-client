// Marmot の招待の置き場の決まり（src/nostr/marmot/inboxPolicy.ts）：1 人あたりの上限と、いっぱいのときに誰の招待を捨てるか
import assert from "node:assert/strict";
import { test } from "node:test";

import { planWelcomeStore, type WelcomeSlot } from "../../src/nostr/marmot/inboxPolicy";

const FRIEND = "f".repeat(64);
const FRIEND2 = "e".repeat(64);
const stranger = (n: number) => n.toString(16).padStart(64, "0");
const follows = new Set([FRIEND, FRIEND2]);
const followed = (p: string) => follows.has(p);
const slot = (key: string, from: string, receivedAt: number): WelcomeSlot => ({ key, from, receivedAt });

test("空きがあれば、何も消さずに置く", () => {
  assert.deepEqual(planWelcomeStore([slot("a", FRIEND, 1)], stranger(1), followed, 40, 3), { accept: true, evict: [] });
});

test("1 人からは 3 件まで。4 件目は、その人の古いものと入れ替える", () => {
  const s = stranger(1);
  const existing = [slot("x1", s, 10), slot("x2", s, 20), slot("x3", s, 30), slot("f", FRIEND, 5)];
  assert.deepEqual(planWelcomeStore(existing, s, followed, 40, 3), { accept: true, evict: ["x1"] });
});

test("いっぱいなら、フォローしていない人の古いものから捨てる（フォローしている人の招待はもっと古くても残る）", () => {
  const existing = [slot("f", FRIEND, 1), slot("s1", stranger(1), 2), slot("s2", stranger(2), 3), slot("s3", stranger(3), 4)];
  assert.deepEqual(planWelcomeStore(existing, stranger(9), followed, 4, 3), { accept: true, evict: ["s1"] });
  assert.deepEqual(planWelcomeStore(existing, FRIEND2, followed, 4, 3), { accept: true, evict: ["s1"] });
});

test("知らない人がたくさん送っても、フォローしている人の招待は押し出されない", () => {
  let store: WelcomeSlot[] = [slot("f1", FRIEND, 1), slot("f2", FRIEND2, 2)];
  for (let i = 0; i < 200; i++) {
    const plan = planWelcomeStore(store, stranger(i + 1), followed, 40, 3);
    assert.ok(plan.accept);
    store = store.filter((s) => !plan.evict.includes(s.key));
    store.push(slot("s" + i, stranger(i + 1), 10 + i));
    assert.ok(store.length <= 40);
  }
  assert.ok(store.some((s) => s.key === "f1"));
  assert.ok(store.some((s) => s.key === "f2"));
});

test("全部がフォローしている人の招待なら、知らない人のものは置かず、フォローしている人のものは古いものと入れ替える", () => {
  const existing = [slot("f1", FRIEND, 1), slot("f2", FRIEND2, 2)];
  assert.deepEqual(planWelcomeStore(existing, stranger(1), followed, 2, 3), { accept: false, evict: [] });
  assert.deepEqual(planWelcomeStore(existing, FRIEND2, followed, 2, 3), { accept: true, evict: ["f1"] });
});

test("同じ人の入れ替えで空いたら、ほかの人の招待は消さない", () => {
  const s = stranger(1);
  const existing = [slot("a", s, 1), slot("b", s, 2), slot("c", s, 3), slot("f", FRIEND, 0)];
  assert.deepEqual(planWelcomeStore(existing, s, followed, 4, 3), { accept: true, evict: ["a"] });
});
