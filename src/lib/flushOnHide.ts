// まとめ書き（届いたものを少しためてから端末に書く）を、ページを閉じる・読み込み直す・アプリが裏に回るときは待たずに書く。
// DM の封筒は「処理済み」として端末に残る（dm/db.web.ts は pagehide で待たずに書く）ので、封筒から取り出した中身
// （足あと・「見ました」・既読など）を書く前にページが消えると、中身だけが消えて二度と読み直されない（2026-12-10）
import { AppState, Platform } from "react-native";

const flushers = new Set<() => void>();
let hooked = false;

function runAll() {
  for (const fn of [...flushers]) {
    try {
      fn();
    } catch {
      // 1 つ書けなくても、ほかは書く
    }
  }
}

function hook() {
  if (hooked) return;
  hooked = true;
  if (Platform.OS === "web") {
    if (typeof globalThis.addEventListener === "function") globalThis.addEventListener("pagehide", runAll);
    return;
  }
  AppState.addEventListener("change", (s) => {
    if (s === "background") runAll();
  });
}

/** fn を、ページを閉じるとき（Web）・アプリが裏に回るとき（iPhone・Android）に呼ぶ。fn は、たまっている分がなければ何もしない形にする */
export function flushOnHide(fn: () => void): void {
  flushers.add(fn);
  hook();
}
