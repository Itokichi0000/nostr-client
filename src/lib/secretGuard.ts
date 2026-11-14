// 秘密鍵（nsec1…・ncryptsec1…）を、投稿・DM・Kemuri・記事に書いたまま送らないための見張り。
// 貼りまちがい（npub と nsec を取りちがえるなど）で秘密鍵を公開すると、取り返しがつかない（だれでもなりすませる）ので、
// 送る前に止めて、わけを出す。打った文はそのまま残す（消してから送り直せるように）
import { Alert } from "./alert";
import { feedback } from "./feedback";
import { findSecret, type SecretKind } from "./secretText";
import { t } from "@/i18n";

export { findSecret, type SecretKind };

// 出すときに t() する
const MESSAGE: Record<SecretKind, string> = {
  // i18n-ignore
  nsec: "秘密鍵（nsec1…）が入っています。秘密鍵を知られると、だれでもあなたになりすませます。送るのをやめました。秘密鍵を消してから送ってください（公開してよいのは npub1… のほうです）。",
  ncryptsec:
    // i18n-ignore
    "パスワードで暗号化した秘密鍵（ncryptsec1…）が入っています。パスワードを当てられると、だれでもあなたになりすませます。送るのをやめました。消してから送ってください。",
};

/** 送ろうとした文に秘密鍵が入っていたときのエラー（署名の前に投げる。送らない） */
export class SecretInTextError extends Error {
  constructor(readonly kind: SecretKind) {
    super(t(MESSAGE[kind]));
  }
}

/** 署名の前の見張り：秘密鍵が入っていたら投げる（画面の確かめをすり抜けたときの最後の止め） */
export function assertNoSecret(...texts: (string | null | undefined)[]): void {
  for (const text of texts) {
    const kind = findSecret(text);
    if (kind) throw new SecretInTextError(kind);
  }
}

/**
 * 画面の送るボタンで使う：秘密鍵が入っていたら、わけをダイアログで出して true（呼んだ側は送らずに戻る）。
 * 打った文は消さない
 */
export function stopIfSecret(...texts: (string | null | undefined)[]): boolean {
  for (const text of texts) {
    const kind = findSecret(text);
    if (!kind) continue;
    feedback.error();
    Alert.alert(kind === "nsec" ? t("秘密鍵が入っています") : t("暗号化した秘密鍵が入っています"), t(MESSAGE[kind]), [{ text: t("わかった"), style: "cancel" }]);
    return true;
  }
  return false;
}
