// 署名の確かめ（verify.js）：NDK の覚え書きに頼らず、写しを 1 つずつ確かめる
import assert from "node:assert/strict";
import { test } from "node:test";
import { finalizeEvent, generateSecretKey } from "nostr-tools";

import { copyFilter, fetchLatestVerified, fetchVerified, genuine, newest } from "../src/verify.js";

const sk = generateSecretKey();
const real = finalizeEvent({ kind: 1, created_at: 1_700_000_000, tags: [], content: "ほんもの" }, sk);
const broken = { ...real, sig: real.sig.slice(0, -2) + (real.sig.endsWith("00") ? "11" : "00") };

test("署名だけを壊した写し・中身を変えた写しは通さない", () => {
  assert.equal(genuine(real), true);
  assert.equal(genuine(broken), false);
  assert.equal(genuine({ ...real, content: "にせもの" }), false);
  assert.equal(genuine(null), false);
});

test("壊れた写しが先に届いても、あとの本物は通す。同じ写しは 1 回だけ", () => {
  const pass = copyFilter();
  assert.equal(pass(broken), null);
  assert.equal(pass(broken), null);
  assert.equal(pass(real), real);
  // 本物を確かめたあとの写しは通さない（同じ通知を 2 回出さない）
  assert.equal(pass({ ...real }), null);
});

test("いちばん新しいもの（同じ時刻なら id の小さいもの）", () => {
  const a = { id: "b", created_at: 2 };
  const b = { id: "a", created_at: 2 };
  const c = { id: "c", created_at: 1 };
  assert.equal(newest([c, a, b]), b);
  assert.equal(newest([]), null);
});

// ─── 頼んだ条件に合うか（リレーが別の人・別の種類のイベントを返しても使わない） ─────────

const other = generateSecretKey();
const me = finalizeEvent({ kind: 3, created_at: 1_700_000_000, tags: [["p", "b".repeat(64)]], content: "" }, sk);
const intruder = finalizeEvent({ kind: 3, created_at: 1_700_000_500, tags: [["p", "c".repeat(64)]], content: "" }, other);

/** NDK の代わり：条件を見ずに、決めたイベントを返す（悪いリレーのまね。NDK 3.0.3 の dispatchEvent の確かめに頼らない） */
const answering = (events) => ({
  subscribe(filter, opts) {
    setTimeout(() => {
      for (const e of events) opts.onEvent(e);
      opts.onEose();
    }, 1);
    return { stop() {} };
  },
});

test("copyFilter：条件（書いた人・kind・タグ・since / until）に合わないものは、本物の署名でも通さない", () => {
  const pass = copyFilter({ filters: { kinds: [3], authors: [me.pubkey] } });
  assert.equal(pass(intruder), null, "別の人の kind 3");
  assert.equal(pass(me), me);
  assert.equal(copyFilter({ filters: { kinds: [1], authors: [me.pubkey] } })(me), null, "別の kind");
  assert.equal(copyFilter({ filters: { "#p": ["d".repeat(64)] } })(me), null, "宛先のタグがない");
  assert.equal(copyFilter({ filters: { since: me.created_at + 1 } })(me), null, "since より前");
  assert.equal(copyFilter({ filters: { until: me.created_at - 1 } })(me), null, "until より後");
  // 条件を配列で渡したときは、どれか 1 つに合えばよい
  assert.equal(copyFilter({ filters: [{ kinds: [1] }, { kinds: [3] }] })(me), me);
  // タグの形が壊れたものは落ちずに通さない
  assert.equal(copyFilter({ filters: { "#p": ["b".repeat(64)] } })({ ...me, tags: [null] }), null);
});

test("copyFilter：今より 10 分以上先の時刻のものは通さない（流し直されても、また通知にならないように）", () => {
  const now = () => 1_700_000_000_000;
  const soon = finalizeEvent({ kind: 1, created_at: 1_700_000_000 + 300, tags: [], content: "5 分先" }, sk);
  const later = finalizeEvent({ kind: 1, created_at: 1_700_000_000 + 3600, tags: [], content: "1 時間先" }, sk);
  const pass = copyFilter({ futureSec: 600, now });
  assert.equal(pass(soon), soon);
  assert.equal(pass(later), null);
  // futureSec を渡さなければ見ない（前からの使い方）
  assert.equal(copyFilter()(later), later);
});

test("fetchVerified：リレーが別の人の新しい kind 3 を先に返しても、頼んだ人のものだけを返す", async () => {
  const got = await fetchVerified(answering([intruder]), { kinds: [3], authors: [me.pubkey] }, { ms: 500 });
  assert.deepEqual(got, []);
  const latest = await fetchLatestVerified(answering([intruder, me]), { kinds: [3], authors: [me.pubkey] }, { ms: 500 });
  assert.equal(latest?.id, me.id, "別の人の新しいイベントで、本人の一覧が隠れた");
  // ids で頼んだときも、ほかの id は返さない
  assert.equal(await fetchLatestVerified(answering([intruder]), { ids: [me.id] }, { ms: 500 }), null);
});
