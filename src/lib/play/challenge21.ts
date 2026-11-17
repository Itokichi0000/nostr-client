// 21 文字チャレンジの数え方。投稿画面（送る前）と表示（札を出すか）で、同じ関数を使う。
// 画面の部品を持たない（tests/unit/challenge21.test.ts）。
//
// 数えないもの：空白・改行、リンク（http…）、Nostr の参照（nostr:npub1… など）、@ から始まる言葉（メンション）、
// 見えない文字（ゼロ幅の文字・異体字の印）。投稿画面は、添付の URL とメンションを送るときに書き足す・書き換えるので、
// それらを数えないことで、送る前と送ったあとで同じ数になる
// 数えるのは符号位置（[...text] と同じ。つないだ絵文字は、中の絵文字の数になる）

export const CHALLENGE_LEN = 21;

/** これより長い文は数えない（21 文字ではない） */
const MAX_TEXT = 3000;
const TOO_LONG = 9999;

const LINK = /https?:\/\/\S{1,2000}/g;
const NOSTR_REF = /(?:nostr:)?(?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]{6,2000}/g;
const AT_WORD = /(^|\s)@[^\s@]{1,64}/g;

/** 見えない文字（幅のない文字・向きの印・異体字の印） */
function invisible(cp: number): boolean {
  return (
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x2069) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    cp === 0xfeff ||
    cp === 0x00ad ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

/** チャレンジの文字数 */
export function challengeCount(text: string): number {
  if (text.length > MAX_TEXT) return TOO_LONG;
  const rest = text.replace(LINK, " ").replace(NOSTR_REF, " ").replace(AT_WORD, "$1");
  let n = 0;
  for (const ch of rest) {
    if (ch.trim() === "") continue;
    if (invisible(ch.codePointAt(0)!)) continue;
    n++;
  }
  return n;
}

export const isChallenge21 = (text: string): boolean => challengeCount(text) === CHALLENGE_LEN;
