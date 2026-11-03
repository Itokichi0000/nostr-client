// iPhone・Android の Release では、タイマー・イベントの聞き手・Promise の外で捕まえていない例外が出ると、
// React Native がアプリごと落とす（RCTFatal）。Web では console に出るだけなので、Web の確認では気づけない。
// 描画の外の例外は落とさずに記録だけする（描画の中の例外は、アプリのエラーの画面・ListGuard が受ける）。
// 記録は「重さの記録」に出し、端末にも少しだけ残す（落ちて開き直したあとでも、何が起きたかを送ってもらえるように）
import { kv } from "./kv";
import { redactSecrets } from "./secretText";

type Handler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsLike = { getGlobalHandler(): Handler; setGlobalHandler(handler: Handler): void };

export type RecordedError = { at: number; message: string; where: string };

const KEY = "noroshi.errors.v1";
const MAX = 12;
let errors: RecordedError[] = [];
try {
  const saved = JSON.parse(kv.getItem(KEY) ?? "[]");
  // 前の版で伏せずに残したものも、読むときに伏せる
  if (Array.isArray(saved))
    errors = saved
      .filter((e) => e && typeof e.message === "string")
      .slice(-MAX)
      .map((e) => ({ at: Number(e.at) || 0, message: redactSecrets(e.message), where: typeof e.where === "string" ? redactSecrets(e.where) : "" }));
} catch {
  errors = [];
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      kv.setItem(KEY, JSON.stringify(errors));
    } catch {
      // 保存できなくても使い続ける
    }
  }, 2000);
}

/** スタックのはじめの数行（ファイルの場所だけ。中身の文字列は入れない） */
function whereOf(error: unknown): string {
  const stack = error instanceof Error && typeof error.stack === "string" ? error.stack : "";
  return stack
    .split("\n")
    .slice(1, 4)
    .map((l) => l.trim().slice(0, 120))
    .join(" ← ");
}

export function recordError(error: unknown) {
  // 秘密鍵・接続文字列の合言葉は伏せてから残す（記録は「重さの記録」で人に送ってもらうもの）。切る前に伏せる
  const message = redactSecrets((error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 4000)).slice(0, 240);
  const last = errors.at(-1);
  // 同じ例外が続けて出るときは 1 つにまとめる（数だけ足す）
  if (last && last.message === message && Date.now() - last.at < 60_000) {
    last.at = Date.now();
    return;
  }
  errors.push({ at: Date.now(), message, where: redactSecrets(whereOf(error)) });
  if (errors.length > MAX) errors = errors.slice(-MAX);
  save();
}

export function recentErrors(): RecordedError[] {
  return errors.slice();
}

export function clearRecordedErrors() {
  errors = [];
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  try {
    kv.removeItem(KEY);
  } catch {
    // 消せなくても困らない
  }
}

const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
if (utils && !__DEV__) {
  utils.setGlobalHandler((error) => {
    // 落とさない。記録だけして続ける（開発のビルドでは、いままでどおり赤い画面で知らせる）
    try {
      recordError(error);
      // 端末のログ（Xcode・adb logcat で読める）にも、秘密を伏せた文だけを出す
      console.warn("[noroshi] 捕まえていない例外", redactSecrets(error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 400));
    } catch {
      // 記録で失敗しても落とさない
    }
  });
}
