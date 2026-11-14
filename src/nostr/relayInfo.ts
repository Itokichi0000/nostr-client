// リレーの情報（NIP-11）。リレーの URL を https に読みかえて、Accept: application/nostr+json で聞く。
// 返事はリレーの運営者が書いたもの（他人の文字列）なので、形と長さを確かめてから使う。
// 家の中・このパソコンを指すリレー（ws://localhost など）には聞かない（relayUrl.ts の isSafeRelayUrl）。
// 転送は受けず（safeFetch.ts の fetchNoRedirect）、時間（8 秒）と大きさ（64KB）の上限を付ける
import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";

import { isSafeRelayUrl } from "@/lib/relayUrl";
import { fetchNoRedirect, timeoutSignal } from "@/lib/safeFetch";
import { t } from "@/i18n";

export type RelayFees = { amount: number; unit: string; period?: number; kinds?: number[] };

export type RelayInfo = {
  name?: string;
  description?: string;
  icon?: string;
  banner?: string;
  /** 運営者の公開鍵（64 桁の 16 進数のときだけ） */
  pubkey?: string;
  contact?: string;
  software?: string;
  version?: string;
  supportedNips: number[];
  limitation: {
    maxMessageLength?: number;
    maxSubscriptions?: number;
    maxLimit?: number;
    maxContentLength?: number;
    minPowDifficulty?: number;
    authRequired?: boolean;
    paymentRequired?: boolean;
    restrictedWrites?: boolean;
    createdAtLowerLimit?: number;
    createdAtUpperLimit?: number;
  };
  fees: { admission: RelayFees[]; subscription: RelayFees[]; publication: RelayFees[] };
  paymentsUrl?: string;
  postingPolicy?: string;
  privacyPolicy?: string;
  termsOfService?: string;
  countries: string[];
  languages: string[];
};

/** 読まなかったわけ（local：家の中・このパソコンのリレー、failed：返事がない・形が違う） */
export type RelayInfoResult = { info: RelayInfo } | { error: "local" | "failed" };

const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 8000;
/** 読めた情報をおぼえる時間（同じ画面を開き直すたびに聞かない） */
const KEEP_MS = 10 * 60_000;

const cache = new Map<string, { at: number; result: Promise<RelayInfoResult> }>();

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url.trim();
  }
};

/** wss://host/path → https://host/path（ws:// は http://） */
export function infoUrlOf(relayUrl: string): string {
  return relayUrl.trim().replace(/^ws(s?):\/\//i, "http$1://");
}

const str = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  // 制御文字（改行は残す）を取り、長さをそろえる
  const s = v.replace(/[\u0000-\u0009\u000b-\u001f\u007f‪-‮⁦-⁩]/g, "").trim();
  return s ? [...s].slice(0, max).join("") : undefined;
};
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const https = (v: unknown): string | undefined => {
  const s = str(v, 512);
  return s && /^https:\/\/[^\s]+$/i.test(s) ? s : undefined;
};

function fees(v: unknown): RelayFees[] {
  if (!Array.isArray(v)) return [];
  const out: RelayFees[] = [];
  for (const f of v.slice(0, 8)) {
    if (!f || typeof f !== "object") continue;
    const o = f as Record<string, unknown>;
    const amount = num(o.amount);
    if (amount === undefined) continue;
    out.push({
      amount,
      unit: str(o.unit, 12) ?? "msats",
      period: num(o.period),
      kinds: Array.isArray(o.kinds) ? o.kinds.filter((k): k is number => Number.isInteger(k)).slice(0, 20) : undefined,
    });
  }
  return out;
}

/** 返事の JSON を、出してよい形にする（知らない形のものは捨てる） */
export function parseRelayInfo(raw: unknown): RelayInfo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const j = raw as Record<string, unknown>;
  const lim = j.limitation && typeof j.limitation === "object" ? (j.limitation as Record<string, unknown>) : {};
  const fee = j.fees && typeof j.fees === "object" ? (j.fees as Record<string, unknown>) : {};
  const pubkey = typeof j.pubkey === "string" && /^[0-9a-f]{64}$/.test(j.pubkey) ? j.pubkey : undefined;
  const strings = (v: unknown, n: number) => (Array.isArray(v) ? v.map((x) => str(x, 16)).filter((x): x is string => !!x).slice(0, n) : []);
  return {
    name: str(j.name, 80),
    description: str(j.description, 1000),
    icon: https(j.icon),
    banner: https(j.banner),
    pubkey,
    contact: str(j.contact, 200),
    software: str(j.software, 200),
    version: str(j.version, 60),
    supportedNips: Array.isArray(j.supported_nips)
      ? [...new Set(j.supported_nips.map((n) => (typeof n === "string" ? Number(n) : n)).filter((n): n is number => Number.isInteger(n) && n >= 0 && n < 1000))]
          .sort((a, b) => a - b)
          .slice(0, 120)
      : [],
    limitation: {
      maxMessageLength: num(lim.max_message_length),
      maxSubscriptions: num(lim.max_subscriptions),
      maxLimit: num(lim.max_limit),
      maxContentLength: num(lim.max_content_length),
      minPowDifficulty: num(lim.min_pow_difficulty),
      authRequired: bool(lim.auth_required),
      paymentRequired: bool(lim.payment_required),
      restrictedWrites: bool(lim.restricted_writes),
      createdAtLowerLimit: num(lim.created_at_lower_limit),
      createdAtUpperLimit: num(lim.created_at_upper_limit),
    },
    fees: { admission: fees(fee.admission), subscription: fees(fee.subscription), publication: fees(fee.publication) },
    paymentsUrl: https(j.payments_url),
    postingPolicy: https(j.posting_policy),
    privacyPolicy: https(j.privacy_policy),
    termsOfService: https(j.terms_of_service),
    countries: strings(j.relay_countries, 20),
    languages: strings(j.language_tags, 20),
  };
}

async function load(url: string): Promise<RelayInfoResult> {
  // 家の中・このパソコンのリレーには聞かない（公開のページの CSP も http を許していない）
  if (!isSafeRelayUrl(url)) return { error: "local" };
  try {
    const res = await fetchNoRedirect(infoUrlOf(url), { headers: { accept: "application/nostr+json" }, signal: timeoutSignal(TIMEOUT_MS) });
    if (!res.ok) return { error: "failed" };
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MAX_BYTES) return { error: "failed" };
    const text = await res.text();
    if (text.length > MAX_BYTES) return { error: "failed" };
    const info = parseRelayInfo(JSON.parse(text));
    return info ? { info } : { error: "failed" };
  } catch {
    return { error: "failed" };
  }
}

/** リレーの情報を聞く（10 分おぼえる。読めなかったものはおぼえない） */
export function fetchRelayInfo(url: string): Promise<RelayInfoResult> {
  const key = norm(url);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.result;
  const result = load(key);
  cache.set(key, { at: Date.now(), result });
  void result.then((r) => {
    if ("error" in r && r.error === "failed") cache.delete(key);
  });
  return result;
}

/** そのリレーが NIP（番号）に対応していると書いているか（読めなければ false） */
export async function relaySupports(url: string, nip: number): Promise<boolean> {
  const r = await fetchRelayInfo(url);
  return "info" in r && r.info.supportedNips.includes(nip);
}

/** 料金を「1,000 sats / 30 日」のように */
export function feeText(f: RelayFees): string {
  const sats = f.unit === "msats" ? Math.ceil(f.amount / 1000) : f.amount;
  const unit = f.unit === "msats" || f.unit === "sats" ? "sats" : f.unit;
  const per = f.period ? ` / ${f.period >= 86400 ? t("{n} 日", { n: Math.round(f.period / 86400) }) : t("{n} 時間", { n: Math.round(f.period / 3600) })}` : "";
  return `${sats.toLocaleString("ja-JP")} ${unit}${per}`;
}
