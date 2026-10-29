// 秘密鍵（nsec）のコピー。iPhone のクリップボードは、同じ Apple ID のほかの端末（Mac・iPad）にも届き（ユニバーサルクリップボード）、
// ほかのものをコピーするまで残り続ける。控える時間をとってから消す（expo-clipboard は、端末だけ・期限つきのコピーにできない）。
// - 消す時刻を覚えておき、タイマーが止まっていても（iPhone は裏にいるあいだ JavaScript が止まる。ブラウザは隠れたタブのタイマーを間引く）、
//   アプリに戻った・ウインドウに戻ったときに、時刻を過ぎていれば消す（ブラウザは前にないとクリップボードに書けない）
// - あとからほかのものをコピーしていたら消さない（iPhone・Android はクリップボードの中身を見て確かめる。Web はこの画面でのコピーを見る）
import * as Clipboard from "expo-clipboard";
import { AppState, Platform } from "react-native";

/** コピーしてから消すまでの秒数 */
export const SECRET_CLEAR_SEC = 60;

let pending: { text: string; at: number } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let watching = false;

async function clearIfDue() {
  const p = pending;
  if (!p || Date.now() < p.at) return;
  if (Platform.OS === "web") {
    // 前にないと書けない（NotAllowedError）。そのときは次に前に来たときにまた試す
    if (typeof document !== "undefined" && !document.hasFocus()) return;
  } else {
    const now = await Clipboard.getStringAsync().catch(() => null);
    if (now !== null && now !== p.text) {
      // ほかのものに替わっている
      pending = null;
      return;
    }
  }
  try {
    await Clipboard.setStringAsync("");
    if (pending === p) pending = null;
  } catch {
    // 書けなかった。次に戻ったときにまた試す
  }
}

function watch() {
  if (watching) return;
  watching = true;
  AppState.addEventListener("change", (state) => {
    if (state === "active") void clearIfDue();
  });
  if (Platform.OS === "web" && typeof window !== "undefined") {
    window.addEventListener("focus", () => void clearIfDue());
    // この画面でほかのものをコピーしたら、それを消さない
    document.addEventListener("copy", () => {
      pending = null;
    });
  }
}

export async function copySecret(text: string) {
  watch();
  await Clipboard.setStringAsync(text);
  pending = { text, at: Date.now() + SECRET_CLEAR_SEC * 1000 };
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void clearIfDue();
  }, SECRET_CLEAR_SEC * 1000);
}
