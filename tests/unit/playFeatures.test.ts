// 遊び機能のフラグ（src/lib/play/features.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanPlayState, pickMode, playFeature, playSupported, PLAY_FEATURES, PLAY_GROUPS, resolvePlay, MAX_MODE_MEMORY, type PlayFeature } from "../../src/lib/play/features";

const feature = (over: Partial<PlayFeature> = {}): PlayFeature => ({ id: "x", label: "x", desc: "x", group: "fx", kind: "feature", defaultOn: false, ...over });

test("機能の表：id は重ならず、まとまりは表にあるもの、名前と説明がある", () => {
  const ids = PLAY_FEATURES.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  const groups = new Set(PLAY_GROUPS.map((g) => g.id));
  for (const f of PLAY_FEATURES) {
    assert.ok(groups.has(f.group), `${f.id} のまとまり ${f.group} が表にない`);
    assert.ok(f.label.length > 0 && f.desc.length > 0, `${f.id} に名前か説明がない`);
    assert.match(f.id, /^[a-zA-Z][a-zA-Z0-9]*$/);
  }
});

test("重い演出・表示モードは初期オフ（共通方針）", () => {
  for (const f of PLAY_FEATURES) if (f.kind === "mode") assert.equal(f.defaultOn, false, `表示モード ${f.id} が初期オン`);
});

test("resolvePlay：選んでいなければ初期値、選んでいればその値", () => {
  assert.equal(resolvePlay(feature({ defaultOn: true }), undefined, false, "ios"), true);
  assert.equal(resolvePlay(feature({ defaultOn: false }), undefined, false, "ios"), false);
  assert.equal(resolvePlay(feature({ defaultOn: true }), false, false, "ios"), false);
  assert.equal(resolvePlay(feature({ defaultOn: false }), true, false, "web"), true);
});

test("resolvePlay：知らない機能はオフ、使えない端末ではオフ", () => {
  assert.equal(resolvePlay(undefined, true, false, "ios"), false);
  const iosOnly = feature({ defaultOn: true, platforms: ["ios"] });
  assert.equal(resolvePlay(iosOnly, true, false, "web"), false);
  assert.equal(resolvePlay(iosOnly, true, false, "ios"), true);
  assert.equal(playSupported(iosOnly, "android"), false);
});

test("resolvePlay：演出オフのあいだ、演出はいつもオフ（ふつうの機能は止めない）", () => {
  assert.equal(resolvePlay(feature({ kind: "fx", defaultOn: true }), true, true, "ios"), false);
  assert.equal(resolvePlay(feature({ kind: "feature", defaultOn: true }), true, true, "ios"), true);
});

test("cleanPlayState：壊れた値・知らない機能・形の違う値を捨てる", () => {
  assert.deepEqual(cleanPlayState(null), { on: {}, fxOff: false, modes: {} });
  assert.deepEqual(cleanPlayState("x"), { on: {}, fxOff: false, modes: {} });
  assert.deepEqual(cleanPlayState([1, 2]), { on: {}, fxOff: false, modes: {} });
  const cleaned = cleanPlayState({ on: { unknownFeature: true, constructor: true, __proto__: true }, fxOff: "yes", modes: { follow: 3, "": "x", ok: "timeline" } });
  assert.deepEqual(cleaned.on, {});
  assert.equal(cleaned.fxOff, false);
  assert.deepEqual(cleaned.modes, { ok: "timeline" });
  assert.equal(cleanPlayState({ fxOff: true }).fxOff, true);
});

test("cleanPlayState：前からある設定に値がある機能（pref）は、ここには持たない", () => {
  const legacy = PLAY_FEATURES.find((f) => f.pref);
  assert.ok(legacy, "前からある演出が表にない");
  assert.deepEqual(cleanPlayState({ on: { [legacy.id]: false } }).on, {});
  assert.equal(playFeature(legacy.id)?.pref, legacy.pref);
});

test("cleanPlayState：覚える表示モードの数に上限がある", () => {
  const modes: Record<string, string> = {};
  for (let i = 0; i < MAX_MODE_MEMORY + 50; i++) modes[`feed${i}`] = "timeline";
  assert.equal(Object.keys(cleanPlayState({ modes }).modes).length, MAX_MODE_MEMORY);
});

test("pickMode：選んだモードがない・オフなら、はじめのもの", () => {
  assert.equal(pickMode(["timeline", "bbs"], "bbs"), "bbs");
  assert.equal(pickMode(["timeline", "bbs"], "gone"), "timeline");
  assert.equal(pickMode(["timeline"], undefined), "timeline");
  assert.equal(pickMode([], "bbs"), "timeline");
});
