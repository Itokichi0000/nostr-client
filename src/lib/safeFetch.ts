// 他人が書いた URL を取りに行く fetch の決まりごと（転送を受けない・時間で打ち切る）を、Web 版と iPhone・Android 版でそろえる。
//
// ・転送（redirect）：ブラウザは redirect: "error" で断る。iPhone・Android のふつうの fetch（whatwg-fetch）はこの指定を読まずに
//   転送をたどり、たどった先（家の中の機械など）へ OS が GET を送ってしまう（あとで res.url を見て捨てても、送ったあと）。
//   iPhone・Android では expo/fetch（URLSession・OkHttp を直接使う）で頼む。こちらは redirect: "error" を読み、転送先へは
//   つながずに投げる（iOS：willPerformHTTPRedirection で止める。Android：followRedirects(false)。2026-11-27）。
//   念のため、返事の URL（res.url）が頼んだ URL と違えば使わないのも残す（比べ方は redirectCheck.ts）
// ・クッキー：iPhone・Android では他人の URL に送らない（expo/fetch はなにも書かないと送るので、credentials: "omit"）
// ・時間切れ：AbortSignal.timeout・AbortSignal.any・signal.reason は、iPhone・Android の AbortController（abort-controller）にない
//   （呼ぶと落ちる）。時間で打ち切るのは timeoutSignal を使う
import { Platform } from "react-native";

import { sameTarget } from "./redirectCheck";
import { t } from "@/i18n";

/** ms たったら止まる signal（AbortSignal.timeout の代わり） */
export function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

/** 転送を受けない fetch。転送されたら投げる（転送先にはつながない） */
export async function fetchNoRedirect(url: string, init: RequestInit = {}): Promise<Response> {
  if (Platform.OS === "web") return fetch(url, { ...init, redirect: "error" });
  // expo/fetch は iPhone・Android のときだけ、使うときに読む（Web・Node の確かめ（npm run check:native）では読まない）
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { fetch: nativeFetch } = require("expo/fetch") as typeof import("expo/fetch");
  const res = (await nativeFetch(url, { credentials: "omit", ...(init as object), redirect: "error" })) as unknown as Response;
  // expo/fetch は転送されたら投げているので、ここに来るのは転送のなかったときだけ（念のための確かめ）
  if (res.redirected || (res.url && !sameTarget(res.url, url))) throw new TypeError(t("転送された URL は読みません"));
  return res;
}

/**
 * 返事の文を maxBytes までだけ読む（大きさを書かない返事でも、上限を超えたらそこで読むのをやめる）。cut：上限で切った。
 * 読みながら数えられない（iPhone・Android の fetch は返事を全部受け取ってから渡す）ときは、読んでから数える
 * （そのときの上限は、呼ぶ側の時間切れ）
 */
export async function readTextUpTo(res: Response, maxBytes: number): Promise<{ text: string; cut: boolean }> {
  const reader = res.body && typeof res.body.getReader === "function" && typeof TextDecoder === "function" ? res.body.getReader() : null;
  if (!reader) {
    const text = await res.text();
    return text.length > maxBytes ? { text: text.slice(0, maxBytes), cut: true } : { text, cut: false };
  }
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.length > maxBytes) {
      text += decoder.decode(value.subarray(0, maxBytes - total));
      void reader.cancel().catch(() => {});
      return { text, cut: true };
    }
    total += value.length;
    text += decoder.decode(value, { stream: true });
  }
  return { text: text + decoder.decode(), cut: false };
}
