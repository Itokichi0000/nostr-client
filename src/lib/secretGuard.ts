// 秘密鍵（nsec1…・ncryptsec1…）を、投稿・DM・Kemuri・記事に書いたまま送らないための見張り。
// 貼りまちがい（npub と nsec を取りちがえるなど）で秘密鍵を公開すると、取り返しがつかない（だれでもなりすませる）ので、
// 送る前に止めて、わけを出す。打った文はそのまま残す（消してから送り直せるように）
import { Alert } from "./alert";
import { feedback } from "./feedback";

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

const MESSAGE: Record<SecretKind, string> = {
  nsec: "秘密鍵（nsec1…）が入っています。秘密鍵を知られると、だれでもあなたになりすませます。送るのをやめました。秘密鍵を消してから送ってください（公開してよいのは npub1… のほうです）。",
  ncryptsec:
    "パスワードで暗号化した秘密鍵（ncryptsec1…）が入っています。パスワードを当てられると、だれでもあなたになりすませます。送るのをやめました。消してから送ってください。",
};

/** 送ろうとした文に秘密鍵が入っていたときのエラー（署名の前に投げる。送らない） */
export class SecretInTextError extends Error {
  constructor(readonly kind: SecretKind) {
    super(MESSAGE[kind]);
  }
}

/** 署名の前の見張り：秘密鍵が入っていたら投げる（画面の確かめをすり抜けたときの最後の止め） */
export function assertNoSecret(...texts: (string | null | undefined)[]): void {
  for (const t of texts) {
    const kind = findSecret(t);
    if (kind) throw new SecretInTextError(kind);
  }
}

/**
 * 画面の送るボタンで使う：秘密鍵が入っていたら、わけをダイアログで出して true（呼んだ側は送らずに戻る）。
 * 打った文は消さない
 */
export function stopIfSecret(...texts: (string | null | undefined)[]): boolean {
  for (const t of texts) {
    const kind = findSecret(t);
    if (!kind) continue;
    feedback.error();
    Alert.alert(kind === "nsec" ? "秘密鍵が入っています" : "暗号化した秘密鍵が入っています", MESSAGE[kind], [{ text: "わかった", style: "cancel" }]);
    return true;
  }
  return false;
}
