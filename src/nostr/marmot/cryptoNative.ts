// iPhone・Android（Hermes）には WebCrypto（crypto.subtle）がない。Marmot の MLS（marmot-ts に同梱の ts-mls）は、
// ふだん HPKE を @hpke/core の WebCrypto 版で動かすので、そのままでは鍵パッケージも作れない。
// ここでは暗号そのものは書かず、検証済みの部品をつなぐだけにする：
//   ・HPKE の骨組み … @hpke/core の CipherSuite（RFC 9180）
//   ・X25519 の KEM … @hpke/dhkem-x25519 の X25519（noble）と @hpke/common の Dhkem
//   ・HKDF-SHA256 … @noble/hashes の extract / expand
//   ・AES-128-GCM … @noble/ciphers の gcm
//   ・署名（Ed25519）とハッシュ … ts-mls の noble 版（subtle がなければ noble を使う）
// 使うのは Marmot が決めている暗号スイート 0x0001（MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519）だけ。
// Web 版・Mac アプリは WebCrypto 版（ts-mls の既定）をそのまま使う。
// 同じ結果になることは `node scripts/marmot-check.mjs` が、WebCrypto 版と突き合わせて確かめる。
//
// このファイルは Node のスクリプトからも読むので、"@/…" の import を使わない
import { Dhkem, HkdfSha256Native } from "@hpke/common";
import { CipherSuite } from "@hpke/core";
import { X25519 } from "@hpke/dhkem-x25519";
import { defaultCryptoProvider, nobleCryptoProvider, type CiphersuiteImpl, type CryptoProvider, type Hpke } from "@internet-privacy/marmot-ts/mls";
import { gcm } from "@noble/ciphers/aes.js";
import { expand, extract } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

/** Marmot が使う暗号スイート */
const SUITE_ID = 1;
const HASH_SIZE = 32;
const KEM_ID = 0x0020;
const AEAD_ID = 0x0001;

type Bytes = ArrayBuffer | ArrayBufferView;

const u8 = (b: Bytes): Uint8Array => (b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
/** ちょうどその長さの ArrayBuffer にする（noble の返す配列が、大きなバッファの一部でも困らないように） */
const ab = (b: Uint8Array): ArrayBuffer => b.slice().buffer as ArrayBuffer;

/** HKDF-SHA256（@hpke の KDF の形に合わせた入れもの。計算は @noble/hashes） */
class JsHkdfSha256 extends HkdfSha256Native {
  // WebCrypto を取りに行かない
  override async _setup(): Promise<void> {}
  override async extract(salt: Bytes, ikm: Bytes): Promise<ArrayBuffer> {
    const s = salt.byteLength === 0 ? new Uint8Array(HASH_SIZE) : u8(salt);
    return ab(extract(sha256, u8(ikm), s));
  }
  override async expand(prk: Bytes, info: Bytes, len: number): Promise<ArrayBuffer> {
    return ab(expand(sha256, u8(prk), u8(info), len));
  }
  override async extractAndExpand(salt: Bytes, ikm: Bytes, info: Bytes, len: number): Promise<ArrayBuffer> {
    return this.expand(await this.extract(salt, ikm), info, len);
  }
}

/** DHKEM(X25519, HKDF-SHA256)。@hpke/dhkem-x25519 の同じ名前のものと違うのは、KDF が WebCrypto を使わないことだけ */
class JsDhkemX25519 extends Dhkem {
  override readonly id = KEM_ID;
  override readonly secretSize = 32;
  override readonly encSize = 32;
  override readonly publicKeySize = 32;
  override readonly privateKeySize = 32;
  constructor() {
    const kdf = new JsHkdfSha256();
    super(KEM_ID, new X25519(kdf), kdf);
  }
}

/** AES-128-GCM（@hpke の AEAD の形に合わせた入れもの。計算は @noble/ciphers） */
class JsAes128Gcm {
  readonly id = AEAD_ID;
  readonly keySize = 16;
  readonly nonceSize = 12;
  readonly tagSize = 16;
  createEncryptionContext(key: ArrayBuffer) {
    const k = new Uint8Array(key).slice();
    return {
      seal: async (iv: ArrayBuffer, data: ArrayBuffer, aad: ArrayBuffer): Promise<ArrayBuffer> => ab(gcm(k, u8(iv), u8(aad)).encrypt(u8(data))),
      open: async (iv: ArrayBuffer, data: ArrayBuffer, aad: ArrayBuffer): Promise<ArrayBuffer> => ab(gcm(k, u8(iv), u8(aad)).decrypt(u8(data))),
    };
  }
}

// ts-mls は鍵を「CryptoKey」として持ち回る（中身は見ない）。ここでは @hpke の鍵の入れものがそれにあたる
type Key = Parameters<Hpke["exportPublicKey"]>[0];
type Secret = Parameters<Hpke["exportPrivateKey"]>[0];
const asKey = (k: unknown) => k as Key;
const asSecret = (k: unknown) => k as Secret;
const hpkeKey = (k: unknown) => k as CryptoKey;

/** ts-mls の Hpke の形にする（ts-mls の makeGenericHpke と同じつなぎ方。暗号は cs に任せる） */
function makeHpke(): Hpke {
  const cs = new CipherSuite({ kem: new JsDhkemX25519(), kdf: new JsHkdfSha256(), aead: new JsAes128Gcm() as never });
  const none = new ArrayBuffer(0);
  return {
    async open(privateKey, kemOutput, ciphertext, info, aad) {
      const pt = await cs.open({ recipientKey: hpkeKey(privateKey), enc: ab(kemOutput), info: ab(info) }, ab(ciphertext), aad ? ab(aad) : none);
      return new Uint8Array(pt);
    },
    async seal(publicKey, plaintext, info, aad) {
      const r = await cs.seal({ recipientPublicKey: hpkeKey(publicKey), info: ab(info) }, ab(plaintext), aad ? ab(aad) : none);
      return { ct: new Uint8Array(r.ct), enc: new Uint8Array(r.enc) };
    },
    async exportSecret(publicKey, exporterContext, length, info) {
      const ctx = await cs.createSenderContext({ recipientPublicKey: hpkeKey(publicKey), info: ab(info) });
      return { enc: new Uint8Array(ctx.enc), secret: new Uint8Array(await ctx.export(ab(exporterContext), length)) };
    },
    async importSecret(privateKey, exporterContext, kemOutput, length, info) {
      const ctx = await cs.createRecipientContext({ recipientKey: hpkeKey(privateKey), info: ab(info), enc: ab(kemOutput) });
      return new Uint8Array(await ctx.export(ab(exporterContext), length));
    },
    importPrivateKey: async (k) => asSecret(await cs.kem.deserializePrivateKey(ab(k))),
    importPublicKey: async (k) => asKey(await cs.kem.deserializePublicKey(ab(k))),
    exportPublicKey: async (k) => new Uint8Array(await cs.kem.serializePublicKey(hpkeKey(k))),
    exportPrivateKey: async (k) => new Uint8Array(await cs.kem.serializePrivateKey(hpkeKey(k))),
    encryptAead: async (key, nonce, aad, plaintext) => gcm(key, nonce, aad ?? new Uint8Array()).encrypt(plaintext),
    decryptAead: async (key, nonce, aad, ciphertext) => gcm(key, nonce, aad ?? new Uint8Array()).decrypt(ciphertext),
    async deriveKeyPair(ikm) {
      const kp = await cs.kem.deriveKeyPair(ab(ikm));
      return { privateKey: asSecret(kp.privateKey), publicKey: asKey(kp.publicKey) };
    },
    async generateKeyPair() {
      const kp = await cs.kem.generateKeyPair();
      return { privateKey: asSecret(kp.privateKey), publicKey: asKey(kp.publicKey) };
    },
    keyLength: cs.aead.keySize,
    nonceLength: cs.aead.nonceSize,
  };
}

let cached: Promise<CiphersuiteImpl> | null = null;

/** WebCrypto を使わない暗号の部品（iPhone・Android 用）。Marmot の暗号スイート（0x0001）だけ */
export const hermesCryptoProvider: CryptoProvider = {
  getCiphersuiteImpl(id: number): Promise<CiphersuiteImpl> {
    if (id !== SUITE_ID) return Promise.reject(new Error(`この端末では使えない暗号スイートです（${id}）`) /* i18n-ignore（Node の確かめでも読む） */);
    cached ??= (async () => {
      // 署名（Ed25519）・ハッシュ・乱数は ts-mls の noble 版。HPKE と KDF だけを、WebCrypto を使わないものに替える
      const base = await nobleCryptoProvider.getCiphersuiteImpl(id);
      return {
        ...base,
        kdf: {
          extract: async (salt: Uint8Array, ikm: Uint8Array) => extract(sha256, ikm, salt.length === 0 ? new Uint8Array(HASH_SIZE) : salt),
          expand: async (prk: Uint8Array, info: Uint8Array, len: number) => expand(sha256, prk, info, len),
          size: HASH_SIZE,
        },
        hpke: makeHpke(),
      };
    })();
    return cached;
  },
};

/**
 * marmot-ts の「既定の部品」も、WebCrypto を使わないものに向ける。
 * marmot-ts は、渡した部品（cryptoProvider）を使わずに既定の部品を呼ぶところがある（鍵パッケージの参照の計算など）ので、
 * 渡すだけでは iPhone・Android で止まる。既定の部品は 1 つの入れものなので、その中身を差し替える
 */
export function routeDefaultCryptoToHermes(): void {
  (defaultCryptoProvider as { getCiphersuiteImpl: CryptoProvider["getCiphersuiteImpl"] }).getCiphersuiteImpl = (id) =>
    hermesCryptoProvider.getCiphersuiteImpl(id);
}
