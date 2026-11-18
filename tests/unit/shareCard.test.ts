// 投稿を画像にして共有するカード（src/components/draw/shareCard.ts）。印の段・長い本文の切り方・ファイルの名前
import assert from "node:assert/strict";
import { test } from "node:test";

import { CARD_MAX_LINES, layoutCard, cardBase } from "../../src/components/draw/noteCard";
import { layoutShareCard, shareCardFileName } from "../../src/components/draw/shareCard";

const input = { name: "のろし", text: "こんにちは", date: "2026/11/17 12:00", tint: "#ff7a2f" };

test("カード：投稿のカードの下に印の段を足し、地と白い面も下へ広げる", () => {
  const base = layoutCard(cardBase(input));
  const card = layoutShareCard(input);
  assert.equal(card.sheet.w, base.sheet.w);
  assert.equal(card.sheet.h, base.sheet.h + 50);
  const [ground, panel] = card.items;
  assert.equal(ground.k, "rect");
  assert.equal(panel.k, "rect");
  if (ground.k === "rect" && panel.k === "rect") {
    assert.equal(ground.h, card.sheet.h);
    assert.equal(panel.y + panel.h, card.sheet.h - 36);
  }
  const texts = card.items.flatMap((it) => (it.k === "text" ? [it.text] : []));
  assert.ok(texts.includes("Noroshi"));
  assert.ok(texts.includes("こんにちは"));
  assert.ok(texts.includes("のろし"));
});

test("カード：印は本文の行と重ならず、白い面の中に収まる", () => {
  const long = { ...input, text: "あ".repeat(2000) };
  const card = layoutShareCard(long);
  const lines = card.items.filter((it) => it.k === "text" && it.size === 42);
  assert.equal(lines.length, CARD_MAX_LINES);
  const lastY = Math.max(...lines.map((it) => (it.k === "text" ? it.y : 0)));
  const mark = card.items.find((it) => it.k === "circle" && it.fill === "#ff3d8b");
  assert.ok(mark && mark.k === "circle");
  if (mark && mark.k === "circle") {
    assert.ok(mark.cy - mark.r > lastY, "印は最後の行より下");
    assert.ok(mark.cy + mark.r < card.sheet.h - 36, "印は白い面の中");
  }
  // 長い本文は切って「…」
  const last = lines[lines.length - 1];
  assert.ok(last.k === "text" && last.text.endsWith("…"));
});

test("ファイルの名前：投稿の id の頭だけ。16 進数でなければ付けない", () => {
  assert.equal(shareCardFileName("abcdef0123456789".repeat(4)), "noroshi-abcdef01.png");
  assert.equal(shareCardFileName("../../etc/passwd"), "noroshi-note.png");
  assert.equal(shareCardFileName(""), "noroshi-note.png");
});
