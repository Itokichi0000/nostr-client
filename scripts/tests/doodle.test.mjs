// 落書き（docs/doodle.md）のユニットテスト：線のエンコード／デコード、各イベントのタグの組み立て。
// 動かし方：npm run test:doodle（Node が src の .ts を直接読む。画面の部品を持たないファイルだけを読む）
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  decodeDoodle,
  decodePoints,
  DOODLE_MAX_BYTES,
  encodeDoodle,
  encodePoints,
  fromBase64Url,
  pointsShown,
  quantize,
  replayPlan,
  REPLAY_MAX_MS,
  REPLAY_MIN_MS,
  simplify,
  toBase64Url,
  utf8Length,
} from "../../src/lib/doodleCodec.ts";
import { dmFileTags, emojiContent, emojiTag, imetaTag } from "../../src/lib/nostrTags.ts";
import {
  DOODLE_REF_TAG,
  DOODLE_STROKES_KIND,
  doodleRefTag,
  readDoodleRefs,
  STAMP_SHORTCODE,
  strokesEventMatches,
  strokesEventTags,
  strokesIdsOf,
} from "../../src/nostr/doodleSpec.ts";
import { replyTags } from "../../src/nostr/replyTags.ts";
import { edgePoint, exportSize, inkLayers, inkPath, sheetFor } from "../../src/components/draw/ink.ts";
import { cardBase, cardSheet, layoutCard, wrapText } from "../../src/components/draw/noteCard.ts";

const hex = (c) => c.repeat(64);

// ---- 線のエンコード／デコード ----

test("base64url：どんな長さのバイト列も、行って戻る", () => {
  for (let n = 0; n < 40; n++) {
    const bytes = Array.from({ length: n }, (_, i) => (i * 37 + n * 11) % 256);
    assert.deepEqual(fromBase64Url(toBase64Url(bytes)), bytes);
  }
  assert.equal(fromBase64Url("@@@@"), null);
  assert.equal(fromBase64Url("A"), null);
});

test("点の並び：差分と可変長の整数にして、同じ点に戻る（大きく飛ぶ点・戻る点も）", () => {
  const pts = [0, 0, 1000, 1000, 0, 1000, 500, 2, 499, 3, 499, 3, 130, 900];
  assert.deepEqual(decodePoints(encodePoints(pts), 1000, 1000), pts);
  // 小さな差は 1 点 2 バイト（base64 で 3 文字弱）
  const line = [];
  for (let i = 0; i < 100; i++) line.push(100 + i * 3, 200 + (i % 5));
  assert.ok(encodePoints(line).length < 100 * 3);
});

test("点の並び：壊れたもの・紙の外・多すぎる点は読まない", () => {
  assert.equal(decodePoints("!!", 1000, 1000), null);
  // 紙の外（x が 1001）
  assert.equal(decodePoints(encodePoints([1001, 5]), 1000, 1000), null);
  // 途中で切れた可変長の整数
  assert.equal(decodePoints(toBase64Url([0x80]), 1000, 1000), null);
  // x だけで y がない
  assert.equal(decodePoints(toBase64Url([2]), 1000, 1000), null);
  const many = [];
  for (let i = 0; i < 50; i++) many.push(i, i);
  assert.equal(decodePoints(encodePoints(many), 1000, 1000, 10), null);
});

test("間引き：まっすぐな線は端の 2 点に、角は残る。元の線から eps より離れない", () => {
  const straight = [];
  for (let i = 0; i <= 50; i++) straight.push(i * 10, 100);
  assert.deepEqual(simplify(straight, 1), [0, 100, 500, 100]);
  const corner = [0, 0, 50, 0, 100, 0, 100, 50, 100, 100];
  assert.deepEqual(simplify(corner, 1), [0, 0, 100, 0, 100, 100]);
  // 波：間引いたあとの折れ線から、元の点がどれも eps より離れていない
  const wave = [];
  for (let i = 0; i <= 200; i++) wave.push(i * 4, 500 + Math.sin(i / 9) * 120);
  const eps = 2.5;
  const out = simplify(wave, eps);
  assert.ok(out.length < wave.length / 2, `間引けていない（${out.length / 2} 点）`);
  const dist = (px, py) => {
    let best = Infinity;
    for (let i = 0; i + 3 < out.length; i += 2) {
      const [ax, ay, bx, by] = [out[i], out[i + 1], out[i + 2], out[i + 3]];
      const dx = bx - ax;
      const dy = by - ay;
      const u = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(px - ax - u * dx, py - ay - u * dy));
    }
    return best;
  };
  for (let i = 0; i < wave.length; i += 2) assert.ok(dist(wave[i], wave[i + 1]) <= eps + 1e-6);
  // 同じ点が 2 つだけ・1 点だけでも落ちない
  assert.deepEqual(simplify([5, 5, 5, 5], 2), [5, 5, 5, 5]);
  assert.deepEqual(simplify([5, 5], 2), [5, 5]);
});

test("量子化：整数にそろえ、紙の外は端に寄せ、同じ位置が続いたら 1 つにする", () => {
  assert.deepEqual(quantize([0.4, 0.4, 0.2, 0.3, 10.6, -4, 2000, 300.5], 1000, 800), [0, 0, 11, 0, 1000, 301]);
});

const sample = () => {
  const strokes = [];
  for (let s = 0; s < 6; s++) {
    const pts = [];
    for (let i = 0; i <= 60; i++) pts.push(100 + i * 12 + s * 3, 150 + s * 110 + Math.sin(i / 5 + s) * 40);
    strokes.push({ pts, color: s === 3 ? null : "#e0452f", width: s % 2 ? 14 : 30, t: 5000 + s * 1500, d: 800 + s * 100 });
  }
  return { v: 1, w: 1000, h: 1000, bg: "#fbf6ea", strokes };
};

test("落書き 1 枚：エンコードして戻すと、色・太さ・時刻・消しゴムが同じで、点は 1.5 以内のずれ", () => {
  const doc = sample();
  const text = encodeDoodle(doc);
  assert.ok(text && utf8Length(text) <= DOODLE_MAX_BYTES);
  const back = decodeDoodle(text);
  assert.ok(back);
  assert.equal(back.strokes.length, doc.strokes.length);
  assert.equal(back.bg, "#fbf6ea");
  back.strokes.forEach((s, i) => {
    assert.equal(s.color, doc.strokes[i].color);
    assert.equal(s.width, doc.strokes[i].width);
    // 時刻は最初の線を 0 にそろえる
    assert.equal(s.t, i * 1500);
    assert.equal(s.d, doc.strokes[i].d);
    // 端の点は残る（整数にそろえたぶんだけずれる）
    assert.ok(Math.abs(s.pts[0] - doc.strokes[i].pts[0]) <= 0.5);
    assert.ok(Math.abs(s.pts.at(-1) - doc.strokes[i].pts.at(-1)) <= 0.5);
  });
  // もう一度エンコードしても、同じ線の数で読める（決まった形）
  assert.equal(decodeDoodle(encodeDoodle(back)).strokes.length, 6);
});

test("落書き 1 枚：下に敷いたもの（画像・カード）と透明な紙も、行って戻る", () => {
  const doc = sample();
  const image = { ...doc, bg: null, base: { t: "image", url: "https://example.com/a.jpg", x: hex("a") } };
  assert.deepEqual(decodeDoodle(encodeDoodle(image)).base, image.base);
  assert.equal(decodeDoodle(encodeDoodle(image)).bg, null);
  const card = { ...doc, bg: null, w: 1000, h: 620, base: { t: "card", name: "みか", date: "2026/11/17", lines: ["こんにちは", "", "のろし🔥"], tint: "#ff7a2f" } };
  card.strokes = card.strokes.map((s) => ({ ...s, pts: s.pts.map((v, i) => (i % 2 ? Math.min(v, 620) : v)) }));
  assert.deepEqual(decodeDoodle(encodeDoodle(card)).base, card.base);
});

test("落書き 1 枚：大きすぎるときは間引きを強め、それでも入らなければ null（画像だけを投稿する）", () => {
  // ぎざぎざの線をたくさん（間引きにくい）
  const strokes = [];
  for (let s = 0; s < 300; s++) {
    const pts = [];
    for (let i = 0; i < 400; i++) pts.push((i * 37 + s * 13) % 1000, (i * 91 + s * 7) % 1000);
    strokes.push({ pts, color: "#2a2723", width: 6, t: s * 100, d: 90 });
  }
  assert.equal(encodeDoodle({ v: 1, w: 1000, h: 1000, bg: "#ffffff", strokes }), null);
  // なめらかな線は、点が多くても間引いて入る
  const smooth = [];
  for (let s = 0; s < 120; s++) {
    const pts = [];
    for (let i = 0; i < 2000; i++) pts.push(50 + i * 0.45, 500 + Math.sin(i / 200 + s) * 300);
    smooth.push({ pts, color: "#3a8ee6", width: 14, t: s * 500, d: 400 });
  }
  const text = encodeDoodle({ v: 1, w: 1000, h: 1000, bg: "#ffffff", strokes: smooth });
  assert.ok(text && utf8Length(text) <= DOODLE_MAX_BYTES, "なめらかな線が入らない");
  assert.equal(decodeDoodle(text).strokes.length, 120);
  // 小さな上限を渡すと、入らないものは null
  assert.equal(encodeDoodle(sample(), 200), null);
  // 線がなければ null
  assert.equal(encodeDoodle({ v: 1, w: 1000, h: 1000, bg: "#ffffff", strokes: [] }), null);
});

test("落書き 1 枚：他人が書いた、形のおかしいデータは読まない", () => {
  const good = JSON.parse(encodeDoodle(sample()));
  const bad = (change) => {
    const o = structuredClone(good);
    change(o);
    return decodeDoodle(JSON.stringify(o));
  };
  assert.ok(decodeDoodle(JSON.stringify(good)));
  assert.equal(decodeDoodle(""), null);
  assert.equal(decodeDoodle("{"), null);
  assert.equal(decodeDoodle("[]"), null);
  assert.equal(decodeDoodle("x".repeat(200_000)), null);
  assert.equal(bad((o) => (o.v = 2)), null);
  assert.equal(bad((o) => (o.w = 5000)), null);
  assert.equal(bad((o) => (o.h = 0.5)), null);
  assert.equal(bad((o) => (o.bg = "red")), null);
  assert.equal(bad((o) => (o.bg = "javascript:alert(1)")), null);
  assert.equal(bad((o) => (o.s = [])), null);
  assert.equal(bad((o) => (o.s[0][0] = "url(#x)")), null);
  assert.equal(bad((o) => (o.s[0][1] = 9999)), null);
  assert.equal(bad((o) => (o.s[0][4] = "***")), null);
  assert.equal(bad((o) => o.s[0].push(1)), null);
  assert.equal(bad((o) => (o.s = Array.from({ length: 601 }, () => o.s[0]))), null);
  assert.equal(bad((o) => (o.base = { t: "image", url: "javascript:alert(1)" })), null);
  assert.equal(bad((o) => (o.base = { t: "image", url: "https://a/" + "b".repeat(600) })), null);
  assert.equal(bad((o) => (o.base = { t: "card", name: "a", date: "b", lines: Array(20).fill("x"), tint: "#ffffff" })), null);
  assert.equal(bad((o) => (o.base = { t: "card", name: "a", date: "b", lines: ["x"], tint: "red" })), null);
  assert.equal(bad((o) => (o.base = { t: "other" })), null);
  // 画像の x が 16 進数でなければ、x だけ捨てて読む
  assert.deepEqual(bad((o) => (o.base = { t: "image", url: "https://example.com/a.png", x: "zz" })).base, { t: "image", url: "https://example.com/a.png" });
});

test("再生の時間割：数秒に縮め、描いた順に並び、休みは短い", () => {
  const strokes = sample().strokes;
  const plan = replayPlan(strokes);
  assert.equal(plan.spans.length, strokes.length);
  assert.ok(plan.total >= REPLAY_MIN_MS && plan.total <= REPLAY_MAX_MS);
  plan.spans.forEach((sp, i) => {
    assert.ok(sp.end > sp.start);
    if (i > 0) assert.ok(sp.start >= plan.spans[i - 1].end);
  });
  assert.ok(Math.abs(plan.spans.at(-1).end - plan.total) < 1);
  // 長い時間をかけて描いても 6 秒まで、1 本だけでも 1.5 秒
  const slow = Array.from({ length: 200 }, (_, i) => ({ ...strokes[0], t: i * 60_000, d: 30_000 }));
  assert.equal(replayPlan(slow).total, REPLAY_MAX_MS);
  assert.equal(replayPlan([{ ...strokes[0], d: 100 }]).total, REPLAY_MIN_MS);
  assert.deepEqual(replayPlan([]), { spans: [], total: 0 });
  // 途中の点の数
  const sp = plan.spans[1];
  const n = strokes[1].pts.length / 2;
  assert.equal(pointsShown(strokes[1], sp, sp.start), 0);
  assert.equal(pointsShown(strokes[1], sp, sp.end), n);
  const half = pointsShown(strokes[1], sp, (sp.start + sp.end) / 2);
  assert.ok(half > n * 0.4 && half < n * 0.6);
});

// ---- 紙・線の重なり ----

test("紙の大きさ：長い辺が 1000、書き出しは長い辺が 1080（縦横比を保つ）", () => {
  assert.deepEqual(sheetFor(1920, 1080), { w: 1000, h: 563 });
  assert.deepEqual(sheetFor(1080, 1920), { w: 563, h: 1000 });
  assert.deepEqual(sheetFor(0, 0), { w: 1000, h: 1000 });
  // 細長すぎる画像は 1:3 まで
  assert.deepEqual(sheetFor(100, 5000), { w: 333, h: 1000 });
  assert.deepEqual(exportSize({ w: 1000, h: 563 }), { width: 1080, height: 608 });
  assert.deepEqual(exportSize({ w: 1000, h: 1000 }, 256), { width: 256, height: 256 });
});

test("線の path：点・直線・曲線", () => {
  assert.equal(inkPath([]), "");
  assert.equal(inkPath([5, 5]), "M5 5L5.1 5");
  assert.equal(inkPath([0, 0, 10, 10]), "M0 0L10 10");
  assert.equal(inkPath([0, 0, 10, 0, 20, 10]), "M0 0Q10 0 15 5L20 10");
});

test("消しゴム（透明な紙）：それより前の線だけを消す重なりにする", () => {
  const d = (id) => ({ pts: [0, 0, 1, 1], color: "#000000", width: 6, id });
  const e = (id) => ({ pts: [0, 0, 1, 1], color: null, width: 24, id });
  const ids = (nodes) => nodes.map((n) => (n.kind === "draw" ? n.strokes.map((s) => s.id).join("") : `(${ids(n.inner)})-${n.erasers.map((s) => s.id).join("")}`)).join(" ");
  assert.equal(ids(inkLayers([d("a"), d("b")])), "ab");
  assert.equal(ids(inkLayers([d("a"), e("x"), d("b")])), "(a)-x b");
  assert.equal(ids(inkLayers([d("a"), e("x"), e("y"), d("b"), e("z"), d("c")])), "((a)-xy b)-z c");
  // 何も描く前の消しゴムは、何も消さない
  assert.equal(ids(inkLayers([e("x"), d("a")])), "a");
  assert.equal(ids(inkLayers([])), "");
});

// ---- 返信用のカード ----

test("カード：全角は 1 行 19 文字ほどで折り返し、英単語は途中で切らず、長すぎる文は「…」で切る", () => {
  const jp = wrapText("あ".repeat(45));
  assert.equal(jp.length, 3);
  assert.ok(jp[0].length >= 18 && jp[0].length <= 20);
  const en = wrapText("The quick brown fox jumps over the lazy dog and keeps running through the forest");
  assert.ok(en.length >= 2);
  for (const line of en) assert.ok(!/^\s|\s$/.test(line), `行の端に空白：「${line}」`);
  assert.equal(en.join(" "), "The quick brown fox jumps over the lazy dog and keeps running through the forest");
  // 1 行より長い単語（URL など）は切る
  const url = wrapText("https://example.com/" + "a".repeat(120));
  assert.ok(url.length >= 3);
  // 行の数の上限
  const long = wrapText("い".repeat(1000));
  assert.equal(long.length, 10);
  assert.ok(long.at(-1).endsWith("…"));
  const many = wrapText(Array.from({ length: 30 }, (_, i) => `行${i}`).join("\n"));
  assert.equal(many.length, 10);
  assert.ok(many.at(-1).endsWith("…"));
  // 空の行は 1 つまで、端の空の行は出さない
  assert.deepEqual(wrapText("\n\nあ\n\n\n\nい\n\n"), ["あ", "", "い"]);
  assert.deepEqual(wrapText(""), []);
});

test("カード：行の数で紙の高さが決まり、描くものは紙の中に収まる", () => {
  const short = cardBase({ name: "みか", text: "こんにちは", date: "11月17日", tint: "#ff7a2f" });
  assert.deepEqual(cardSheet(short), { w: 1000, h: 620 });
  const long = cardBase({ name: "a".repeat(100), text: "う".repeat(1000), date: "x", tint: "#ff7a2f" });
  assert.equal([...long.name].length, 24);
  const { sheet, items } = layoutCard(long);
  assert.ok(sheet.h <= 1000 && sheet.h > 620);
  for (const it of items) if (it.k === "text") assert.ok(it.y < sheet.h - 40, "文字がカードの外");
  // 描き順のデータに入れて戻しても、同じカードになる
  const doc = { v: 1, w: sheet.w, h: sheet.h, bg: null, base: long, strokes: [{ pts: [1, 1, 50, 50], color: "#000000", width: 6 }] };
  assert.deepEqual(layoutCard(decodeDoodle(encodeDoodle(doc)).base), layoutCard(long));
});

// ---- タグ ----

test("落書きの投稿（kind 1）：imeta（NIP-92）に url・m・x・size・dim・alt が入る", () => {
  const m = { url: "https://blossom.example/abc.png", sha256: hex("a"), mime: "image/png", size: 12345, width: 1080, height: 1080, alt: "落書き\nねこ" };
  assert.deepEqual(imetaTag(m), ["imeta", "url https://blossom.example/abc.png", "m image/png", `x ${hex("a")}`, "size 12345", "dim 1080x1080", "alt 落書き ねこ"]);
  // 大きさ・説明がなければ付けない
  assert.deepEqual(imetaTag({ ...m, width: undefined, alt: " " }), ["imeta", "url https://blossom.example/abc.png", "m image/png", `x ${hex("a")}`, "size 12345"]);
});

test("描き順の参照：kind 1 には独自のタグで付け、e タグは使わない。読むときは形を確かめる", () => {
  assert.equal(DOODLE_STROKES_KIND, 2773);
  const tag = doodleRefTag({ id: hex("1"), relay: "wss://relay.example", x: hex("a") });
  assert.deepEqual(tag, [DOODLE_REF_TAG, hex("1"), "wss://relay.example", hex("a")]);
  assert.notEqual(tag[0], "e");
  assert.deepEqual(doodleRefTag({ id: hex("1"), x: hex("a") }), ["noroshi-doodle", hex("1"), "", hex("a")]);
  const tags = [["e", hex("9"), "", "root"], tag, ["noroshi-doodle", "nothex", "", hex("a")], ["noroshi-doodle", hex("2"), "http://not-a-relay", hex("b")], ["noroshi-doodle", hex("3"), "", "short"]];
  assert.deepEqual(readDoodleRefs(tags), [
    { id: hex("1"), relay: "wss://relay.example", x: hex("a") },
    { id: hex("2"), x: hex("b") },
  ]);
  assert.deepEqual(strokesIdsOf(tags), [hex("1"), hex("2")]);
  assert.equal(readDoodleRefs(Array.from({ length: 20 }, () => tag)).length, 8);
  assert.deepEqual(readDoodleRefs([]), []);
});

test("描き順のイベント（kind 2773）：x・dim・alt のタグ。書いた人・id・画像が合うものだけを使う", () => {
  const tags = strokesEventTags({ sha256: hex("a"), width: 1080, height: 608 });
  assert.deepEqual(tags, [["x", hex("a")], ["dim", "1080x608"], ["alt", "Doodle stroke data for replay (Noroshi)"]]);
  assert.deepEqual(strokesEventTags({ sha256: hex("a") }).map((t) => t[0]), ["x", "alt"]);
  const ref = { id: hex("1"), x: hex("a") };
  const ev = { id: hex("1"), kind: 2773, pubkey: hex("c"), tags };
  assert.equal(strokesEventMatches(ev, ref, hex("c")), true);
  assert.equal(strokesEventMatches(ev, ref, hex("d")), false, "ほかの人が書いた描き順を使った");
  assert.equal(strokesEventMatches({ ...ev, kind: 1 }, ref, hex("c")), false);
  assert.equal(strokesEventMatches({ ...ev, id: hex("2") }, ref, hex("c")), false);
  assert.equal(strokesEventMatches(ev, { id: hex("1"), x: hex("b") }, hex("c")), false, "ほかの画像の描き順を使った");
});

test("落書きリプライ：NIP-10 の root / reply の e タグと p タグ", () => {
  const me = hex("e");
  // スレッドの最初の投稿への返信：root だけ
  const top = { id: hex("1"), pubkey: hex("a"), tags: [], relay: { url: "wss://r.example" } };
  assert.deepEqual(replyTags(top, me), [["e", hex("1"), "wss://r.example", "root", hex("a")], ["p", hex("a")]]);
  // 返信への返信：root は元の投稿、reply はすぐ上の投稿。p は返信先の人が先頭、自分には付けない
  const mid = {
    id: hex("2"),
    pubkey: hex("b"),
    tags: [["e", hex("1"), "wss://r.example", "root", hex("a")], ["p", hex("a")], ["p", me]],
  };
  assert.deepEqual(replyTags(mid, me), [["e", hex("1"), "wss://r.example", "root", hex("a")], ["e", hex("2"), "", "reply", hex("b")], ["p", hex("b")], ["p", hex("a")]]);
  // 印のない古い形：最初の e タグが root
  const old = { id: hex("3"), pubkey: hex("b"), tags: [["e", hex("1")], ["e", hex("2")]] };
  assert.deepEqual(replyTags(old, me).slice(0, 2), [["e", hex("1"), "", "root"], ["e", hex("3"), "", "reply", hex("b")]]);
  // 外した人には p を付けない（返信先の作者は外せない）
  assert.deepEqual(replyTags(mid, me, new Set([hex("a"), hex("b")])).filter((t) => t[0] === "p"), [["p", hex("b")]]);
});

test("手描きスタンプ：名前は半角の英数字と _ だけ。リアクション（kind 7）は :名前: と emoji タグ", () => {
  for (const ok of ["neko", "neko_2", "A1", "_"]) assert.ok(STAMP_SHORTCODE.test(ok), ok);
  for (const ng of ["", "ねこ", "neko-2", "a b", ":neko:", "a".repeat(31)]) assert.ok(!STAMP_SHORTCODE.test(ng), ng);
  assert.equal(emojiContent("neko_2"), ":neko_2:");
  assert.deepEqual(emojiTag("neko_2", "https://blossom.example/n.png"), ["emoji", "neko_2", "https://blossom.example/n.png"]);
  assert.deepEqual(emojiTag("neko", "https://b/n.png", "30030:" + hex("a") + ":pack"), ["emoji", "neko", "https://b/n.png", "30030:" + hex("a") + ":pack"]);
});

test("手書き DM（kind 15）：暗号化の種類・鍵・nonce・ハッシュ・大きさのタグ。画像の URL は中身に入れ、タグには入れない", () => {
  const f = { url: "https://blossom.example/enc", mime: "image/png", key: "k".repeat(64), nonce: "n".repeat(32), hash: hex("f"), size: 4321, dim: "1080x1080" };
  assert.deepEqual(dmFileTags(f), [
    ["file-type", "image/png"],
    ["encryption-algorithm", "aes-gcm"],
    ["decryption-key", "k".repeat(64)],
    ["decryption-nonce", "n".repeat(32)],
    ["x", hex("f")],
    ["size", "4321"],
    ["dim", "1080x1080"],
  ]);
  assert.deepEqual(dmFileTags({ mime: "image/png", key: "k", nonce: "n" }).map((t) => t[0]), ["file-type", "encryption-algorithm", "decryption-key", "decryption-nonce"]);
  assert.ok(!dmFileTags(f).flat().includes(f.url));
});

test("紙の外へ出た線は、紙の縁を横切るところで終わる（端に沿って引かない）", () => {
  // 下へ出た：まっすぐ下なら、同じ x の下の縁
  assert.deepEqual(edgePoint(300, 900, 300, 1400, 1000, 1000), [300, 1000]);
  // 斜めに右下へ出た：先に横切る縁（右の縁）
  assert.deepEqual(edgePoint(900, 500, 1100, 600, 1000, 1000), [1000, 550]);
  // 左上へ出た
  assert.deepEqual(edgePoint(100, 100, -100, 50, 1000, 1000), [0, 75]);
  // 縁の上の点からなら、その点のまま
  assert.deepEqual(edgePoint(0, 500, -50, 500, 1000, 1000), [0, 500]);
});
