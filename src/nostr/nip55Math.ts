// NIP-55（Android の署名アプリ）の、画面も NDK も持たない計算。ユニットテスト tests/unit/nip55.test.ts
import { nip19 } from "nostr-tools";

const HEX64 = /^[0-9a-f]{64}$/;
const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

/** ContentResolver の頼みの名前（content://<パッケージ>.<名前>）と、Intent の type */
export const NIP55_METHODS = {
  get_public_key: "GET_PUBLIC_KEY",
  sign_event: "SIGN_EVENT",
  nip04_encrypt: "NIP04_ENCRYPT",
  nip04_decrypt: "NIP04_DECRYPT",
  nip44_encrypt: "NIP44_ENCRYPT",
  nip44_decrypt: "NIP44_DECRYPT",
} as const;

export type Nip55Type = keyof typeof NIP55_METHODS;

/** 署名アプリの「公開鍵」の答え（16 進数か npub）を 16 進数にする。読めなければ null */
export function readPubkeyResult(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (HEX64.test(text.toLowerCase())) return text.toLowerCase();
  if (!/^npub1[02-9ac-hj-np-z]{58}$/.test(text)) return null;
  try {
    const d = nip19.decode(text);
    return d.type === "npub" && typeof d.data === "string" && HEX64.test(d.data) ? d.data : null;
  } catch {
    return null;
  }
}

/** Android のパッケージ名として使ってよい形か（content:// の URI に入れるため） */
export function isPackageName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && PACKAGE.test(value);
}

/**
 * NIP-46 の権限の書き方（"sign_event:1,nip44_encrypt"）を、NIP-55 の get_public_key に渡す形
 * （[{ "type": "sign_event", "kind": 1 }, { "type": "nip44_encrypt" }]）にする
 */
export function nip55Permissions(perms: string): { type: string; kind?: number }[] {
  const out: { type: string; kind?: number }[] = [];
  const seen = new Set<string>();
  for (const raw of perms.split(",")) {
    const item = raw.trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    const [type, kind] = item.split(":");
    if (!type || !/^[a-z0-9_]{1,40}$/.test(type)) continue;
    if (kind !== undefined) {
      const n = Number(kind);
      if (!Number.isInteger(n) || n < 0 || n > 65535) continue;
      out.push({ type, kind: n });
    } else {
      out.push({ type });
    }
  }
  return out;
}

/** 署名アプリの答え（Intent の result か、古い形の signature）から、署名（128 桁の 16 進数）を取り出す */
export function readSignature(result: { result?: unknown; signature?: unknown } | null | undefined): string | null {
  for (const v of [result?.result, result?.signature]) {
    if (typeof v === "string" && /^[0-9a-f]{128}$/i.test(v.trim())) return v.trim().toLowerCase();
  }
  return null;
}

/** 暗号文・平文の答え。空でない文字列だけ */
export function readText(result: { result?: unknown } | null | undefined): string | null {
  const v = result?.result;
  return typeof v === "string" && v.length > 0 ? v : null;
}
