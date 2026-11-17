// 独自の kind・タグ（src/nostr/customEvents.ts）
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

import { allCustomNames, CUSTOM_KINDS, CUSTOM_TAGS, DM_TAGS } from "../../src/nostr/customEvents";

/** NIP で決まっている kind のうち、近い番号のもの（重ならないことの確かめ。nips の README から） */
const NIP_KINDS = [0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 20, 21, 22, 40, 41, 42, 43, 44, 62, 64, 818, 1018, 1021, 1022, 1040, 1059, 1063, 1068, 1111, 1222, 1244, 1311, 1337, 1617, 1621, 1971, 1984, 1985, 1986, 1987, 2003, 2004, 2022, 4550, 5000, 6000, 7000, 7374, 7375, 7376, 9041, 9321, 9467, 9734, 9735, 9802];

test("独自の kind：NIP の kind と重ならず、互いにも重ならない", () => {
  const kinds = Object.values(CUSTOM_KINDS);
  assert.equal(new Set(kinds).size, kinds.length);
  for (const k of kinds) {
    assert.ok(!NIP_KINDS.includes(k), `kind ${k} は NIP で使われている`);
    // ふつうのイベントの範囲（1000〜9999）。置き換え型・一時・アドレス指定の範囲に入れない
    assert.ok(k >= 1000 && k < 10000, `kind ${k} がふつうのイベントの範囲でない`);
    // DVM（5000〜7000）・グループの操作（9000〜9030）の範囲に入れない
    assert.ok(!(k >= 5000 && k <= 7000) && !(k >= 9000 && k <= 9030), `kind ${k} がほかの NIP の範囲`);
  }
});

test("独自の名前：互いに重ならない。タグの名前は noroshi- で始まる（前からの video-t を除く）", () => {
  const names = allCustomNames();
  assert.equal(new Set(names).size, names.length);
  for (const name of [...Object.values(CUSTOM_TAGS), ...Object.values(DM_TAGS)]) {
    if (name === CUSTOM_TAGS.videoTime) continue;
    assert.match(name, /^noroshi-[a-z][a-z0-9-]*$/);
  }
  // 1 文字のタグ（リレーが索引にする）を独自に使わない
  for (const name of names) assert.ok(name.length > 1);
});

test("通知サーバーの足あとの kind が、アプリと同じ", () => {
  const server = fs.readFileSync(new URL("../../server/src/format.js", import.meta.url), "utf8");
  const m = /FOOTPRINT_KIND\s*=\s*"?(\d+)"?/.exec(server);
  assert.ok(m, "server/src/format.js に FOOTPRINT_KIND がない");
  assert.equal(Number(m[1]), CUSTOM_KINDS.footprint);
});

test("仕様書（docs/custom-events.md）に、独自の kind と名前が全部書いてある", () => {
  const doc = fs.readFileSync(new URL("../../docs/custom-events.md", import.meta.url), "utf8");
  for (const k of Object.values(CUSTOM_KINDS)) assert.ok(doc.includes(String(k)), `kind ${k} が仕様書にない`);
  for (const name of allCustomNames()) assert.ok(doc.includes(name), `${name} が仕様書にない`);
});
