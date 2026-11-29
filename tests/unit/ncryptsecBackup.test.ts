// パスワードで暗号化した鍵（ncryptsec）の写し（src/lib/ncryptsecBackup.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { encryptWithFallback, forgetNcryptsec, rememberNcryptsec, savedNcryptsecs } from "../../src/lib/ncryptsecBackup";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const PK = "a".repeat(64);
const NC = "ncryptsec1" + "q".repeat(150);

test("写しを置き・読み・ログアウトで消す。形の違うものは置かない・出さない", () => {
  const s = memoryStorage();
  rememberNcryptsec(PK, NC, s);
  rememberNcryptsec("short", NC, s);
  rememberNcryptsec("b".repeat(64), "nsec1abc", s);
  s.setItem("noroshi-ncryptsec:" + "c".repeat(64), "garbage");
  s.setItem("other", NC);
  assert.deepEqual(savedNcryptsecs(s), [{ pubkey: PK, ncryptsec: NC }]);
  forgetNcryptsec(PK, s);
  assert.deepEqual(savedNcryptsecs(s), []);
  assert.deepEqual(savedNcryptsecs(undefined), []);
});

test("2^18 で作れなかったら（メモリーが取れない）2^17 で作る", () => {
  const tried: number[] = [];
  const out = encryptWithFallback(
    (logn) => {
      tried.push(logn);
      if (logn === 18) throw new RangeError("Array buffer allocation failed");
      return `ok${logn}`;
    },
    18,
    17,
  );
  assert.equal(out, "ok17");
  assert.deepEqual(tried, [18, 17]);
  assert.equal(encryptWithFallback((logn) => `ok${logn}`, 18, 17), "ok18");
});
