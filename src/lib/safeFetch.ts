// 他人が書いた URL を取りに行く fetch の決まりごと（転送を受けない・時間で打ち切る）を、Web 版と iPhone・Android 版でそろえる。
//
// ・転送（redirect）：ブラウザは redirect: "error" で断るが、iPhone・Android の fetch（whatwg-fetch）はこの指定を読まずに
//   転送をたどる。たどった先（res.url）が頼んだ URL と違えば、返事を使わない
// ・時間切れ：AbortSignal.timeout・AbortSignal.any・signal.reason は、iPhone・Android の AbortController（abort-controller）にない
//   （呼ぶと落ちる）。時間で打ち切るのは timeoutSignal を使う
import { Platform } from "react-native";

import { parseUrl, stripTrailingSlashes } from "./urlParts";
import { t } from "@/i18n";

/** ms たったら止まる signal（AbortSignal.timeout の代わり） */
export function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

function safeDecode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** 同じ場所を指しているか（プロトコル・ホスト名・ポート・パス。末尾の「/」と %xx の書き方の違いは同じとみる） */
function sameTarget(a: string, b: string): boolean {
  const x = parseUrl(a);
  const y = parseUrl(b);
  if (!x || !y) return false;
  const path = (p: string) => stripTrailingSlashes(safeDecode(p));
  // 日本語などのドメインは、返事の URL では punycode（xn--）になることがあるので、そのときはホスト名を比べない
  const ascii = (h: string) => !/[^\x00-\x7f]/.test(h);
  const sameHost = !ascii(x.hostname) || !ascii(y.hostname) || (x.hostname === y.hostname && x.port === y.port);
  return x.protocol === y.protocol && sameHost && path(x.pathname) === path(y.pathname);
}

/** 転送を受けない fetch。転送されたら投げる */
export async function fetchNoRedirect(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, { ...init, redirect: "error" });
  // ブラウザは redirect: "error" で投げているので、ここに来るのは転送のなかったときだけ（見るのは iPhone・Android だけ）
  if (Platform.OS !== "web" && res.url && !sameTarget(res.url, url)) throw new TypeError(t("転送された URL は読みません"));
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
