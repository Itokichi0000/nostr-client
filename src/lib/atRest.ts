// Web 版・Mac アプリ：localStorage に置く大事なもの（リモート署名の記録・復号した DM）を、暗号化してから置く。
// 鍵は WebCrypto の AES-GCM（256 ビット）。取り出せない鍵（extractable: false）として作り、IndexedDB に置く
// （CryptoKey はそのまま IndexedDB に入れられ、取り出せないまま残る）。書くたびに新しい 12 バイトの iv を使う。
//
// 守れるもの：ブラウザのプロフィールのフォルダ・バックアップの写し、localStorage だけを読む拡張機能。
// 守れないもの：このページの中で動くスクリプト（XSS など）。鍵を取り出せなくても、鍵で復号はできてしまう。
//
// 鍵の置き場（KeyStore）は差し替えられる（テストでは IndexedDB の代わりにメモリーを使う）

/** 暗号化した値の頭につける印（これがない値は、前の版が置いた平文） */
export const SEALED_PREFIX = "enc1:";

export type KeyStore = {
  /** 置いてある鍵（なければ null） */
  get(): Promise<CryptoKey | null>;
  /** まだ鍵がなければ key を置く。すでにあれば（ほかのタブが先に置いたなど）置いてある方を返す */
  putIfAbsent(key: CryptoKey): Promise<CryptoKey>;
};

export type Sealer = {
  /** 暗号化して文字列にする。label（置き場の名前）も一緒に確かめるので、別の置き場に写した値は開けない */
  seal(plain: string, label: string): Promise<string>;
  /**
   * 開く。印のない値は前の版の平文として、そのまま返す（legacy: true。呼ぶ側が暗号化して置き直す）。
   * 開けない（鍵が違う・壊れている）ときは null
   */
  open(stored: string, label: string): Promise<{ value: string; legacy: boolean } | null>;
};

export const isSealed = (v: string): boolean => v.startsWith(SEALED_PREFIX);

function toBase64(bytes: Uint8Array): string {
  let s = "";
  // 大きな DM の記録でも引数の数の上限を超えないよう、少しずつ文字にする
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const IV_BYTES = 12;

/** 鍵を用意して（なければ作って置く）、暗号化・復号をする。鍵を用意できない環境では reject する */
export function createSealer(store: KeyStore, c: Crypto = globalThis.crypto): Sealer {
  let keyPromise: Promise<CryptoKey> | null = null;
  const key = () => {
    if (!keyPromise) {
      const p = (async () => {
        if (!c?.subtle) throw new Error("WebCrypto is not available");
        const have = await store.get();
        if (have) return have;
        const made = await c.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        return store.putIfAbsent(made);
      })();
      keyPromise = p;
      // 失敗したら、次に呼ばれたときにまた試す
      p.catch(() => {
        if (keyPromise === p) keyPromise = null;
      });
    }
    return keyPromise;
  };
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  return {
    async seal(plain, label) {
      const k = await key();
      const iv = c.getRandomValues(new Uint8Array(IV_BYTES));
      const ct = new Uint8Array(await c.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(label) }, k, enc.encode(plain)));
      const out = new Uint8Array(IV_BYTES + ct.length);
      out.set(iv, 0);
      out.set(ct, IV_BYTES);
      return SEALED_PREFIX + toBase64(out);
    },
    async open(stored, label) {
      if (!isSealed(stored)) return { value: stored, legacy: true };
      const k = await key();
      try {
        const raw = fromBase64(stored.slice(SEALED_PREFIX.length));
        if (raw.length <= IV_BYTES) return null;
        const plain = await c.subtle.decrypt({ name: "AES-GCM", iv: raw.subarray(0, IV_BYTES), additionalData: enc.encode(label) }, k, raw.subarray(IV_BYTES));
        return { value: dec.decode(plain), legacy: false };
      } catch {
        return null;
      }
    },
  };
}

/** メモリーだけの鍵の置き場（テスト用・IndexedDB がないとき用。開き直すと鍵がなくなる） */
export function memoryKeyStore(): KeyStore {
  let held: CryptoKey | null = null;
  return {
    get: async () => held,
    putIfAbsent: async (k) => (held ??= k),
  };
}
