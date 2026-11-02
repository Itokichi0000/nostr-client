// 文の中の秘密（秘密鍵・接続文字列の合言葉）を見つける・伏せる。画面の部品を持たない（記録・検索の履歴からも使う）
export type SecretKind = "nsec" | "ncryptsec";

/**
 * nsec は 32 バイトを bech32 にしたもの（nsec1 のあとに 58 文字）。ひと文字まちがえたものも、ほとんど元に戻せるので止める
 * （チェックサムで確かめない）。前後に bech32 の文字が続くもの（もっと長い文字列の一部）は数えない。
 * ncryptsec（NIP-49。パスワードで暗号化した秘密鍵）はもっと長い。量指定子には上限を付ける
 */
const NSEC = /(?<![02-9ac-hj-np-z])nsec1[02-9ac-hj-np-z]{58}(?![02-9ac-hj-np-z])/i;
const NCRYPTSEC = /ncryptsec1[02-9ac-hj-np-z]{80,600}/i;

/** 文の中に秘密鍵があれば、その種類 */
export function findSecret(text: string | null | undefined): SecretKind | null {
  if (!text) return null;
  // 全角の英数字（コピーのときに変わることがある）も半角にしてから見る
  const s = text.normalize("NFKC");
  if (NSEC.test(s)) return "nsec";
  if (NCRYPTSEC.test(s)) return "ncryptsec";
  return null;
}

/**
 * 記録（例外の文・重さの記録）に残す前に、秘密を伏せる。途中で切れたもの（nsec1 のあとが短い）も伏せる。
 * 64 桁ほどの 16 進数（秘密鍵の 16 進数・接続文字列の secret）も伏せる（公開鍵・イベントの id も消えるが、記録には要らない）
 */
export function redactSecrets(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/ncryptsec1[02-9ac-hj-np-z]{4,600}/gi, "ncryptsec1…")
    .replace(/nsec1[02-9ac-hj-np-z]{4,80}/gi, "nsec1…")
    .replace(/nostr\+walletconnect:\/\/[^\s"'<>]{0,2000}/gi, "nostr+walletconnect://…")
    .replace(/((?:bunker|nostrconnect):\/\/[^\s"'<>]{0,2000}?[?&]secret=)[^\s&"'<>]{0,400}/gi, "$1…")
    .replace(/(?<![0-9a-f])[0-9a-f]{40,4096}/gi, "<hex>");
}
