// Marmot（marmot-ts）が保存する値を、文字列（JSON）にして戻す。
// 値には Uint8Array・bigint・Map・Set が入る（ブラウザの IndexedDB はそのまま保存できるが、iPhone・Android の SQLite は文字列にする）。
// このファイルは Node のスクリプトからも読むので、"@/…" の import を使わない

const HEX = "0123456789abcdef";

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += HEX[bytes[i] >> 4] + HEX[bytes[i] & 15];
  return out;
}

function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || /[^0-9a-f]/.test(hex)) throw new Error("保存した値が壊れています") /* i18n-ignore（Node の確かめでも読むので t を使わない） */;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

// 印のキー。ふつうの値のキーとぶつからないよう、長い名前にする
const TAG = "$noroshi";

type Tagged = { [TAG]: "u8" | "big" | "map" | "set" | "date" | "esc"; v: unknown };

function pack(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return { [TAG]: "big", v: value.toString() } satisfies Tagged;
  if (value instanceof Uint8Array) return { [TAG]: "u8", v: toHex(value) } satisfies Tagged;
  if (value instanceof ArrayBuffer) return { [TAG]: "u8", v: toHex(new Uint8Array(value)) } satisfies Tagged;
  if (value instanceof Date) return { [TAG]: "date", v: value.getTime() } satisfies Tagged;
  if (value instanceof Map) return { [TAG]: "map", v: [...value].map(([k, v]) => [pack(k), pack(v)]) } satisfies Tagged;
  if (value instanceof Set) return { [TAG]: "set", v: [...value].map(pack) } satisfies Tagged;
  if (Array.isArray(value)) return value.map(pack);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = pack(v);
    // 値がたまたま印と同じキーを持っていたら、包んで区別する
    return Object.hasOwn(out, TAG) ? ({ [TAG]: "esc", v: out } satisfies Tagged) : out;
  }
  return value;
}

function unpack(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(unpack);
  const obj = value as Record<string, unknown>;
  if (Object.hasOwn(obj, TAG)) {
    const { v } = obj as Tagged;
    switch (obj[TAG]) {
      case "u8":
        return fromHex(String(v));
      case "big":
        return BigInt(String(v));
      case "date":
        return new Date(Number(v));
      case "map":
        return new Map((v as [unknown, unknown][]).map(([k, x]) => [unpack(k), unpack(x)]));
      case "set":
        return new Set((v as unknown[]).map(unpack));
      case "esc": {
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = unpack(x);
        return out;
      }
      default:
        throw new Error("保存した値が壊れています") /* i18n-ignore（Node の確かめでも読むので t を使わない） */;
    }
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = unpack(v);
  return out;
}

export function encodeValue(value: unknown): string {
  return JSON.stringify(pack(value));
}

export function decodeValue<T>(text: string): T {
  return unpack(JSON.parse(text)) as T;
}
