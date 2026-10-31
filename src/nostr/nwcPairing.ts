// ワンタップでウォレットをつなぐ（NWC のつなぎ方 NWC-07。Alby Go・Primal などが対応）。
//   1. このアプリが nostrnwc://connect?appname=Noroshi&callback=satsosnostr://nwc-connect?state=<合言葉> を開く
//   2. ウォレットのアプリが接続を作り、callback に &value=<nostr+walletconnect://…> を付けて Noroshi を開く
//   3. app/nwc-connect.tsx が受け取り、貼り付けたときと同じ確かめ（wallet.ts の connectWallet → nwc.ts）を通してつなぐ
// 合言葉（state）は、このアプリから頼んだ返事かを見分けるため。合言葉のない・合わない返事（だれかのリンク）は、つなぐ前に聞く。
// 合言葉は秘密ではないので端末の設定（kv）に置く。接続文字列はここに置かない（つないだら Keychain だけ）
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";

import { kv } from "@/lib/kv";
import { openWalletConnectUri } from "@/lib/openUrl";
import { parseNwcUri } from "./nwc";

const PENDING_KEY = "noroshi.nwc.pairing";
/** ウォレットのアプリで操作を終えるまで待つ時間 */
const PENDING_MS = 15 * 60_000;
/** ウォレットのアプリが開き直す、この Noroshi の場所（app.json の scheme） */
export const NWC_CALLBACK = "satsosnostr://nwc-connect";

/** ウォレットのアプリを開く URI（NWC-07）。パラメーターはすべて URI エンコードする */
export function pairingUri(state: string): string {
  const callback = `${NWC_CALLBACK}?state=${state}`;
  return `nostrnwc://connect?appname=${encodeURIComponent("Noroshi")}&callback=${encodeURIComponent(callback)}`;
}

/** ウォレットのアプリを開いてつなぐ。開けなかったら false（対応したウォレットのアプリが入っていない） */
export async function startNwcPairing(): Promise<boolean> {
  const state = bytesToHex(randomBytes(12));
  kv.setItem(PENDING_KEY, JSON.stringify({ state, at: Date.now() }));
  const opened = await openWalletConnectUri(pairingUri(state));
  if (!opened) kv.removeItem(PENDING_KEY);
  return opened;
}

/** 返事の合言葉が、このアプリから頼んだものか（使ったら forgetPairing で消す。1 回だけ使える） */
export function isMyPairing(state: string | undefined): boolean {
  if (!state || !/^[0-9a-f]{24}$/.test(state)) return false;
  let pending: { state?: unknown; at?: unknown } | null = null;
  try {
    pending = JSON.parse(kv.getItem(PENDING_KEY) ?? "null");
  } catch {
    pending = null;
  }
  return !!pending && pending.state === state && typeof pending.at === "number" && Date.now() - pending.at < PENDING_MS;
}

export function forgetPairing() {
  kv.removeItem(PENDING_KEY);
}

/**
 * 返事の合言葉。callback に「?」があるのに、さらに「?value=」を付けるウォレットでは、合言葉のうしろに value が続いて届くので分ける
 * （state=<合言葉>?value=<接続文字列>）
 */
export function splitState(params: Record<string, unknown>): { state?: string; value?: string } {
  const raw = one(params.state);
  if (!raw) return {};
  const q = raw.indexOf("?");
  if (q < 0) return { state: raw };
  const rest = raw.slice(q + 1);
  return { state: raw.slice(0, q), value: rest.startsWith("value=") ? rest.slice(6).trim() : undefined };
}

const one = (v: unknown): string | undefined => (typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : undefined);
const all = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/**
 * 返事（callback の URL のパラメーター）から接続文字列を取り出す。読めなければ null。
 * ウォレットによっては value を URI エンコードせずに付けるので、「+」が空白に変わったもの・
 * relay と secret が別のパラメーターに分かれたものも組み立て直す
 */
export function pairingValue(params: Record<string, unknown>): string | null {
  let value = one(params.value)?.trim() ?? splitState(params).value;
  if (!value || value.length > 2000) return null;
  value = value.replace(/^nostr walletconnect:/i, "nostr+walletconnect:").replace(/^nostrwalletconnect:/i, "nostr+walletconnect:");
  if (!/[?&]secret=/.test(value)) {
    const extra = [...all(params.relay).map((r) => `relay=${encodeURIComponent(r)}`), ...all(params.secret).slice(0, 1).map((s) => `secret=${encodeURIComponent(s)}`)];
    if (extra.length > 0) value += (value.includes("?") ? "&" : "?") + extra.join("&");
  }
  return parseNwcUri(value) ? value : null;
}
