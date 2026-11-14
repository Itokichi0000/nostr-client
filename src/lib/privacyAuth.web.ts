// プライバシーロックの本人の確かめ（Web 版・Mac アプリ）。
// ブラウザの Web 版には指紋・顔で確かめるしくみがないので使わない。
// Mac アプリは、アプリ本体の Touch ID の窓口（desktop/main.js の auth:prompt）があれば使う
import { trackPrompt } from "@/nostr/keyUnlock";
import { desktop } from "./desktop";
import { t } from "@/i18n";

export type LockSupport = { ok: true; name: string } | { ok: false; reason: string };
export type LockReason = "app" | "dm" | "setup";

export async function lockSupport(): Promise<LockSupport> {
  const d = desktop();
  if (!d) {
    return { ok: false, reason: t("ブラウザの Web 版には、指紋・顔で本人を確かめるしくみがないため使えません（iPhone・Android・Mac のアプリで使えます）。") };
  }
  if (!d.auth) return { ok: false, reason: t("この版の Mac アプリでは使えません。Mac アプリを新しくすると使えます。") };
  const ok = await d.auth.available().catch(() => false);
  return ok ? { ok: true, name: "Touch ID" } : { ok: false, reason: t("この Mac では Touch ID が使えないため使えません。") };
}

export async function authenticate(reason: LockReason): Promise<boolean> {
  const d = desktop();
  if (!d?.auth) return false;
  return trackPrompt(d.auth.prompt(reason)).then(
    () => true,
    () => false,
  );
}

export function setupLock(): Promise<boolean> {
  return authenticate("setup");
}

export async function teardownLock(): Promise<void> {}

export type ProbeResult = "ok" | "gone" | "failed";

/** Mac は、Touch ID を出せない（ふたを閉じている・失敗が続いた）ときにロックを外さない（だれでも開けてしまう） */
export async function probeWhenUnsupported(_reason: LockReason): Promise<ProbeResult> {
  return "failed";
}

/** 一時的に使えないときに出す文（Mac は lockSupport のわけをそのまま出す） */
export const unavailableNow: string | null = null;
