// 割り勘 Zap の額・ひとことの受け渡し（src/lib/play/splitZapHandoff.ts）：外のリンクの額を、アプリの中で入れたものとして扱わない
import assert from "node:assert/strict";
import { test } from "node:test";

import { handOffSplitZap, splitZapHandoff } from "../../src/lib/play/splitZapHandoff";

const A = "a".repeat(64);
const B = "b".repeat(64);

test("同じ相手の画面が少しのあいだに開いたときだけ渡す。2 回読んでも同じ", () => {
  handOffSplitZap("e1", A, 500, "hi", 1000);
  assert.deepEqual(splitZapHandoff("e1", A, 2000), { sats: 500, comment: "hi" });
  assert.deepEqual(splitZapHandoff("e1", A, 2000), { sats: 500, comment: "hi" });
});

test("別の相手・別の投稿・時間がたったものは渡さない（外のリンクとして扱う）", () => {
  handOffSplitZap(undefined, A, 21, "", 1000);
  assert.equal(splitZapHandoff(undefined, B, 1500), null);
  assert.equal(splitZapHandoff("e1", A, 1500), null);
  assert.equal(splitZapHandoff(undefined, A, 1000 + 31_000), null);
  assert.equal(splitZapHandoff(undefined, A, 500), null);
  assert.deepEqual(splitZapHandoff(undefined, A, 1500), { sats: 21, comment: "" });
});
