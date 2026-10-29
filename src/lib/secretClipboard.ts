// 秘密鍵（nsec）のコピー。iPhone のクリップボードは、同じ Apple ID のほかの端末（Mac・iPad）にも届き（ユニバーサルクリップボード）、
// ほかのものをコピーするまで残り続ける。控える時間をとってから消す（expo-clipboard は、端末だけ・期限つきのコピーにできない）
import * as Clipboard from "expo-clipboard";

/** コピーしてから消すまでの秒数 */
export const SECRET_CLEAR_SEC = 60;

let timer: ReturnType<typeof setTimeout> | null = null;

export async function copySecret(text: string) {
  await Clipboard.setStringAsync(text);
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void Clipboard.setStringAsync("").catch(() => {});
  }, SECRET_CLEAR_SEC * 1000);
}
