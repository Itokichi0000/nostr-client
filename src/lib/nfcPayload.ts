// 名刺の交換を NFC のカード・シールで（2026-11-19）。カードに書くのは「名刺を交換」の QR と同じ URL（satsosnostr://meet/<npub>）を 1 つだけ。
// ここは部品も NFC のライブラリも持たない（Node のユニットテストがそのまま読む）。NFC を動かすのは lib/nfc.ts
// 他人が書いたカードも読むので、読んだ文字列は形を確かめてから使う（知らない形は捨てる）

/** npub の形（bech32 の文字だけ・長さは 63 文字ちょうど） */
const NPUB = /^npub1[02-9ac-hj-np-z]{58}$/;

/** カードに書く URL（スマホをかざすと Noroshi の「名刺を交換」が開く。QR と同じ） */
export const meetCardUri = (npub: string) => `satsosnostr://meet/${npub}`;

/** NFC カードに書けるか（npub の形のときだけ） */
export const isCardNpub = (npub: string) => NPUB.test(npub);

/**
 * カードから読んだ URL から npub を取り出す。受け付けるのは
 * satsosnostr://meet/<npub>・nostr:<npub>・<npub> だけ（ほかの形・長すぎる文字列は null）
 */
export function npubFromCardUri(uri: unknown): string | null {
  if (typeof uri !== "string" || uri.length > 200) return null;
  const s = uri.trim();
  const body = s.startsWith("satsosnostr://meet/") ? s.slice("satsosnostr://meet/".length) : s.startsWith("nostr:") ? s.slice("nostr:".length) : s;
  // 末尾の「/」「?…」は落とす（ほかのアプリが足すことがある）
  const npub = body.split(/[/?#]/, 1)[0].toLowerCase();
  return NPUB.test(npub) ? npub : null;
}
