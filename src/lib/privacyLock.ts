// プライバシーロック：アプリを開くとき（または DM を開くときだけ）に、Face ID・指紋・Touch ID で本人を確かめる。
// 裏に回って決めた時間がたったら、戻ったときにもう一度確かめる。
// 離れるとき（アプリの切り替え画面に写る前）にも画面を隠す（PrivacyLock.tsx の覆い）。
// 設定はこの端末だけ（アカウントによらない）。秘密のものは入れない
import { AppState } from "react-native";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { isPrompting } from "@/nostr/keyUnlock";
import { kv } from "./kv";
import { authenticate, lockSupport, probeWhenUnsupported, setupLock, teardownLock, unavailableNow, type LockReason } from "./privacyAuth";
import { t } from "@/i18n";

export type LockMode = "off" | "app" | "dm";

/** 文の中に呼び方を入れる（Face ID・Touch ID のような英字は前後に空白） */
export const inWords = (name: string) => (/^[A-Za-z]/.test(name) ? ` ${name} ` : name);

/** 裏にいてもロックしない時間の選択肢（秒） */
// 名前は出すところで t(label) する
export const LOCK_AFTER: { sec: number; label: string }[] = [
  { sec: 0, label: "すぐ" }, // i18n-ignore
  { sec: 60, label: "1 分" }, // i18n-ignore
  { sec: 300, label: "5 分" }, // i18n-ignore
  { sec: 900, label: "15 分" }, // i18n-ignore
];

type Prefs = { mode: LockMode; afterSec: number };

const clean = (p: unknown): Prefs => {
  const o = (p && typeof p === "object" ? p : {}) as Partial<Prefs>;
  return {
    mode: o.mode === "app" || o.mode === "dm" ? o.mode : "off",
    afterSec: LOCK_AFTER.some((l) => l.sec === o.afterSec) ? (o.afterSec as number) : 60,
  };
};

export const usePrivacyLock = create<Prefs>()(
  persist(() => ({ mode: "off" as LockMode, afterSec: 60 }), {
    name: "noroshi.privacyLock",
    storage: createJSONStorage(() => kv),
    version: 1,
    merge: (persisted, current) => ({ ...current, ...clean(persisted) }),
  }),
);

type Runtime = {
  /** 本人の確かめが要る（app はアプリ全体、dm は DM の画面だけ） */
  locked: boolean;
  /** 離れているあいだ（アプリの切り替え画面に中身を写さないように隠す） */
  covered: boolean;
  /** いま確かめている */
  authing: boolean;
  /** うまくいかなかったわけ */
  failed: string | null;
};

// 開いたときは、ロックを使っていれば確かめる
export const useLockRuntime = create<Runtime>()(() => ({
  // 端末の保存場所は読み書きがその場で終わるので、作った時点で前の設定が入っている
  locked: usePrivacyLock.getState().mode !== "off",
  covered: false,
  authing: false,
  failed: null,
}));

/** 本人を確かめてロックを外す。確かめられたら true */
export async function unlockPrivacy(reason: LockReason): Promise<boolean> {
  if (useLockRuntime.getState().authing) return false;
  useLockRuntime.setState({ authing: true, failed: null });
  const support = await lockSupport();
  if (!support.ok) {
    // 「使えない」でも、すぐには外さない。Face ID の失敗が続いて止まっているあいだも「使えない」になる。
    // 置いた項目が消えていたとき（Face ID・パスコードを切った。端末のパスコードが要る）だけ、開けなくならないよう外す
    const probe = await probeWhenUnsupported(reason);
    if (probe !== "failed") {
      useLockRuntime.setState({ authing: false, locked: false, covered: false, failed: null });
      return true;
    }
    useLockRuntime.setState({ authing: false, failed: unavailableNow ? t(unavailableNow) : support.reason });
    return false;
  }
  const ok = await authenticate(reason);
  useLockRuntime.setState(
    ok
      ? { authing: false, locked: false, covered: false, failed: null }
      : { authing: false, failed: t("{name}で確かめられませんでした。もう一度お試しください", { name: inWords(support.name) }).trim() },
  );
  return ok;
}

/**
 * ロックのしかたを変える。使いはじめ・変えるとき・やめるときは本人を確かめる
 * （DM だけのロックのとき、ほかの人が設定から切って DM を読めないように）。
 * 確かめられなかったら、わけを返す（変えない）
 */
export async function changeLock(next: Partial<Prefs>): Promise<string | null> {
  const cur = usePrivacyLock.getState();
  const want = clean({ ...cur, ...next });
  if (want.mode === cur.mode && want.afterSec === cur.afterSec) return null;
  const support = await lockSupport();
  if (cur.mode === "off") {
    if (!support.ok) return support.reason;
    if (!(await setupLock())) return t("{name}で確かめられなかったので、変えませんでした", { name: inWords(support.name) }).trim();
  } else if (!support.ok) {
    // 確かめずには変えない（Face ID の失敗が続いて止まっているときに、ほかの人が切れないように。Mac のふたを閉じているときも）。
    // iPhone・Android で Face ID・パスコードを切った端末（置いた項目が消える）は、切るのに端末のパスコードが要ったので変えてよい
    if ((await probeWhenUnsupported("setup")) === "failed") return unavailableNow ? t(unavailableNow) : support.reason;
  } else if (!(await authenticate("setup"))) {
    return t("{name}で確かめられなかったので、変えませんでした", { name: inWords(support.name) }).trim();
  }
  usePrivacyLock.setState(want);
  // いま確かめたばかりなので、すぐには聞き直さない
  useLockRuntime.setState({ locked: false, covered: false, failed: null });
  if (want.mode === "off") await teardownLock();
  return null;
}

// ─── 離れる・戻る ───────────────────────────────────────

let leftAt: number | null = null;

AppState.addEventListener("change", (state) => {
  const { mode, afterSec } = usePrivacyLock.getState();
  if (mode === "off") return;
  if (state === "active") {
    if (leftAt !== null && Date.now() - leftAt >= afterSec * 1000) useLockRuntime.setState({ locked: true, failed: null });
    leftAt = null;
    useLockRuntime.setState({ covered: false });
    return;
  }
  // Face ID・指紋の画面が出ているあいだも iPhone は「inactive」になる。それは離れたことにしない。
  // 画面が出ているあいだに裏へ回った（background）ときは、ほかと同じく離れたことにする（数えはじめて、中身を隠す）
  if (state === "inactive" && (isPrompting() || useLockRuntime.getState().authing)) return;
  leftAt ??= Date.now();
  useLockRuntime.setState({ covered: true });
});
