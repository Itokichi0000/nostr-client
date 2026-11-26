// Zap（フェーズ4）。NWC（NIP-47）でウォレットにつなぎ、NIP-57 の Zap を送る。
// 接続文字列は Keychain にだけ保存し、画面・ログ・設定ファイルには出さない
import { NDKEvent, NDKPrivateKeySigner, NDKZapper, type NDKSigner, type NDKUser } from "@nostr-dev-kit/ndk";
import type { NDKNWCWallet } from "@nostr-dev-kit/wallet";
import { create } from "zustand";

import { emitPlazaFx } from "@/lib/plazaFx";
import { invoiceMsat } from "@/lib/content";
import { desktop } from "@/lib/desktop";
import { cleanName } from "@/lib/format";
import { markReacted, markZapped } from "@/lib/reactionFx";
import { decodeLud06, invoiceDescribes, sendableProblem } from "@/lib/lnurl";
import { isPrivateHost } from "@/lib/relayUrl";
import { fetchNoRedirect, readTextUpTo, timeoutSignal } from "@/lib/safeFetch";
import { parseUrl, safeEncode } from "@/lib/urlParts";
import { secrets } from "@/lib/secrets";
import { useAccount } from "./account";
import { recordZapOut } from "@/lib/localStats";
import { ndk } from "./ndk";
import { NwcTimeoutError, nwcRequest, openNwcWallet, parseNwcUri, preimageMatches } from "./nwc";
import { verified } from "./sigQueue";
import { bumpZapStats } from "./stats";
import { lightningAddressOf, newestVerifiedProfile, ProfileLookupError, type LightningAddress } from "./verifiedProfile";
import { t } from "@/i18n";

/**
 * 接続文字列はアカウントごとに分けて置く（nwc.connection.<公開鍵>）。前は端末に 1 つだけで、どのアカウントで Zap しても
 * 同じウォレットから払っていた（2 つのアカウントが同じ人だとわかる・別の人のアカウントでも自分のウォレットから払う）
 */
const keyOf = (pubkey: string) => `nwc.connection.${pubkey}`;
/** 前の版の、端末に 1 つだけの置き場。はじめて読むアカウントに 1 回だけ移す */
const LEGACY_KEY = "nwc.connection";
const PREFIX = "nostr+walletconnect://";

type WalletState = {
  status: "none" | "loading" | "ready" | "error";
  balance?: number;
  alias?: string;
  error?: string;
  /** ウォレットが使えると答えた頼み（NIP-47 の get_info の methods）。答えがなければ undefined */
  methods?: string[];
};

export const useWallet = create<WalletState>()(() => ({ status: "none" }));

let wallet: NDKNWCWallet | null = null;
/** いまつないでいるウォレットが、どのアカウントのものか */
let owner: string | null = null;

const me = () => useAccount.getState().pubkey;

/** いまのアカウントのウォレット（ほかのアカウントのものは返さない） */
function currentWallet(): NDKNWCWallet | null {
  return wallet && owner && owner === me() ? wallet : null;
}

/** つないでいるウォレットを手放す（接続文字列は消さない） */
function dropWallet() {
  wallet = null;
  owner = null;
  useWallet.setState({ status: "none", balance: undefined, alias: undefined, error: undefined, methods: undefined });
}

// アカウントを切り替えたら、前のアカウントのウォレットは手放す（新しいアカウントのものは Services が loadWallet でつなぐ）
useAccount.subscribe((s, prev) => {
  if (s.pubkey !== prev.pubkey && owner !== s.pubkey && (wallet || owner || useWallet.getState().status !== "none")) dropWallet();
});

async function open(uri: string, pubkey: string): Promise<NDKNWCWallet> {
  // 接続文字列は自分で読み、返事はウォレット本人のものだけを受ける（nwc.ts）
  const w = openNwcWallet(uri, 30_000);
  // 2 つの問い合わせは同時に出す（順に待つと、つなぐのに 2 倍かかっていた）
  const [info, balanceOk] = await Promise.all([
    w.getInfo().catch(() => undefined),
    w.updateBalance().then(
      () => true,
      () => false,
    ),
  ]);
  // どちらにも返事がなければ、つながっていない（接続文字列の誤り・ウォレットが止まっている）
  if (!info && !balanceOk) throw new Error(t("ウォレットから返事がありません。接続文字列と、ウォレットが動いているかを確かめてください"));
  // つないでいるあいだにアカウントを切り替えたら、前のアカウントのウォレットは持たない
  if (me() !== pubkey) throw new AccountSwitchedError();
  const methods = Array.isArray((info as { methods?: unknown } | undefined)?.methods)
    ? ((info as { methods: unknown[] }).methods.filter((m) => typeof m === "string").slice(0, 40) as string[])
    : undefined;
  // 「つながった」を知らせる前に持っておく。知らせを受けて描いた画面（最近の出入りなど）が、すぐにウォレットを使う。
  // まだ持っていないと loadWallet が保存の空を読んで「つないでいない」に戻していた
  wallet = w;
  owner = pubkey;
  useWallet.setState({
    status: "ready",
    alias: info?.alias,
    balance: w.balance ? Math.floor(w.balance.amount) : undefined,
    error: undefined,
    methods,
  });
  return w;
}

/** つないでいるあいだに、使うアカウントが替わった */
class AccountSwitchedError extends Error {
  constructor() {
    super(t("アカウントを切り替えたので、ウォレットにつなぐのをやめました"));
  }
}

/** そのアカウントの接続文字列。前の版の端末に 1 つだけの置き場にあれば、このアカウントに移す */
async function storedUri(pubkey: string): Promise<string | null> {
  const own = await secrets.get(keyOf(pubkey));
  if (own) return own;
  const legacy = await secrets.get(LEGACY_KEY).catch(() => null);
  if (!legacy) return null;
  await secrets.set(keyOf(pubkey), legacy);
  await secrets.remove(LEGACY_KEY).catch(() => {});
  return legacy;
}

/** つなぎに行っているところ（同じアカウントで同時に呼ばれたら、同じものを待つ） */
let loading: { pubkey: string; done: Promise<void> } | null = null;

/** 保存済みのウォレットにつなぐ（起動後、Zap や設定を開いたときに呼ぶ）。いまのアカウントの接続文字列だけを使う */
export async function loadWallet(): Promise<void> {
  const pubkey = me();
  if (!pubkey) {
    if (wallet || useWallet.getState().status !== "none") dropWallet();
    return;
  }
  if (currentWallet()) return;
  // ほかのアカウントのウォレットを持っていたら手放す
  if (wallet && owner !== pubkey) dropWallet();
  if (loading?.pubkey === pubkey) return loading.done;
  const done = (async () => {
    const uri = await storedUri(pubkey);
    if (me() !== pubkey) return;
    if (!uri) {
      useWallet.setState({ status: "none" });
      return;
    }
    useWallet.setState({ status: "loading" });
    try {
      await open(uri, pubkey);
    } catch (e) {
      if (e instanceof AccountSwitchedError || me() !== pubkey) return;
      useWallet.setState({ status: "error", error: e instanceof Error ? e.message : String(e) });
    }
  })().finally(() => {
    if (loading?.done === done) loading = null;
  });
  loading = { pubkey, done };
  return done;
}

/** 接続文字列を受け取って、いまのアカウントのウォレットとしてつなぐ。つながったら Keychain に保存する */
export async function connectWallet(uri: string): Promise<void> {
  const pubkey = me();
  if (!pubkey) throw new Error(t("ログインしてからウォレットをつないでください"));
  // 保存済みのウォレットにつなぎに行っているところなら、終わるのを待つ（あとから終わった古い接続で上書きしない）
  if (loading) await loading.done.catch(() => {});
  const s = uri.trim();
  if (!s.startsWith(PREFIX)) throw new Error(t("nostr+walletconnect:// から始まる接続文字列を貼り付けてください"));
  if (!parseNwcUri(s)) throw new Error(t("接続文字列を読み取れませんでした。ウォレットの公開鍵・relay・secret が入っているか確かめてください"));
  useWallet.setState({ status: "loading", error: undefined });
  try {
    await open(s, pubkey);
    await secrets.set(keyOf(pubkey), s);
  } catch (e) {
    if (owner === pubkey) {
      wallet = null;
      owner = null;
    }
    if (me() === pubkey) useWallet.setState({ status: "error", error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

/** いまのアカウント（pubkey を渡せばそのアカウント）のウォレットの接続を解除して、接続文字列を消す */
export async function disconnectWallet(pubkey: string | null = me()): Promise<void> {
  if (pubkey) await secrets.remove(keyOf(pubkey));
  if (!pubkey || owner === pubkey || pubkey === me()) dropWallet();
}

/** この端末から、前の版の端末に 1 つだけの接続文字列も消す（最後のアカウントのログアウト） */
export async function forgetLegacyWallet(): Promise<void> {
  await secrets.remove(LEGACY_KEY).catch(() => {});
}

export async function refreshBalance(): Promise<void> {
  const w = currentWallet();
  if (!w) return;
  await w.updateBalance().catch(() => {});
  if (currentWallet() !== w) return;
  useWallet.setState({ balance: w.balance ? Math.floor(w.balance.amount) : undefined });
}

/** いまのアカウントのウォレット（まだつないでいなければつなぐ） */
async function walletForUse(): Promise<NDKNWCWallet | null> {
  if (!currentWallet()) await loadWallet();
  return currentWallet();
}

/**
 * 時間切れになった Zap の相手（投稿の id か公開鍵）。時間切れでも、あとで支払いが通っていることがある。
 * すぐに同じ相手へ送り直すと二重に払うおそれがあるので、1 回だけ止めて確かめてもらう
 */
const uncertain = new Map<string, number>();
const UNCERTAIN_MS = 10 * 60_000;
/** 送っている最中の相手（連打で二重に送らない） */
const sending = new Set<string>();

/** 払っている最中の Zap の相手（投稿の id か公開鍵）。投稿の ⚡ が「払っています」と「払えた」を見分けて出すため */
const useZapSending = create<{ keys: Record<string, true> }>()(() => ({ keys: {} }));

function setSending(key: string, on: boolean) {
  if (on) sending.add(key);
  else sending.delete(key);
  useZapSending.setState((st) => {
    if (on === Object.hasOwn(st.keys, key)) return st;
    const keys = { ...st.keys };
    if (on) keys[key] = true;
    else delete keys[key];
    return { keys };
  });
}

/** この投稿（または人）への Zap を、いま払っているところか */
export const useZapPending = (key: string) => useZapSending((st) => Object.hasOwn(st.keys, key));

// ---- 速さのための下ごしらえ ----

/** 受け取る人の LNURL（lud16 の .well-known/lnurlp）の返事を覚えておく時間 */
const LNURL_TTL_MS = 10 * 60_000;
const lnurlCache = new Map<string, { at: number; body: string; status: number }>();
const LNURLP = /^https:\/\/[^/?#]+\/\.well-known\/lnurlp\/[^/?#]+$/;

/** LNURL の返事の大きさの上限（ふつうは 1KB もない） */
const LNURL_MAX_BYTES = 64 * 1024;

/** https で、家の中・このパソコンを指さない URL か（相手の lud16 / lud06 はだれでも書けるので、家の中の機械に問い合わせない） */
function isPublicHttps(url: unknown): url is string {
  if (typeof url !== "string" || url.length > 2048) return false;
  const u = parseUrl(url);
  return !!u && u.protocol === "https:" && !u.username && !u.password && !isPrivateHost(u.hostname);
}

/**
 * LNURL の返事が Zap（NIP-57）に使えるものか。請求書を取りに行く先（callback）も https の公開の場所であること、
 * Zap の受領に署名する鍵（nostrPubkey）があること
 */
function zapSpecProblem(body: string): string | null {
  let spec: { tag?: unknown; callback?: unknown; allowsNostr?: unknown; nostrPubkey?: unknown; minSendable?: unknown; maxSendable?: unknown };
  try {
    spec = JSON.parse(body);
  } catch {
    return t("相手の Lightning アドレスの返事が読めません");
  }
  if (!spec || typeof spec !== "object") return t("相手の Lightning アドレスの返事が読めません");
  if (spec.tag !== "payRequest") return t("相手の Lightning アドレスが支払いを受け付けていません");
  if (!isPublicHttps(spec.callback)) return t("相手の Lightning アドレスの請求書の取り先が安全ではありません（https ではない、など）");
  if (spec.allowsNostr !== true || typeof spec.nostrPubkey !== "string" || !/^[0-9a-f]{64}$/.test(spec.nostrPubkey))
    return t("相手の Lightning アドレスが Zap に対応していません");
  return null;
}

const jsonResponse = (body: string, status: number) => new Response(body, { status, headers: { "content-type": "application/json" } });

/** 上限までだけ読む（大きすぎる返事で止まらないように） */
async function readLimited(res: Response): Promise<string> {
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > LNURL_MAX_BYTES) throw new Error(t("相手の Lightning アドレスの返事が大きすぎます"));
  // 大きさを書かない返事も、上限を超えたところで読むのをやめる（ブラウザ・Mac アプリ。iPhone は時間切れまで）
  const { text, cut } = await readTextUpTo(res, LNURL_MAX_BYTES);
  if (cut) throw new Error(t("相手の Lightning アドレスの返事が大きすぎます"));
  return text;
}

/**
 * NDK が Zap のときに使う fetch（相手の LNURL の問い合わせだけに使われる）。
 * - https の公開の場所だけに問い合わせ、返事が Zap に使えるかを確かめる（使えなければ 400 を返して NDK に止めてもらう）
 * - lud16（.well-known/lnurlp）の返事は 10 分覚えて、同じ人へ続けて Zap するときに待たないようにする
 */
async function zapFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (!isPublicHttps(url)) return jsonResponse(JSON.stringify({ status: "ERROR", reason: t("相手の Lightning アドレスが https ではありません") }), 400);
  if (init?.method && init.method !== "GET") return fetch(input, init);
  const cacheable = LNURLP.test(url);
  const hit = cacheable ? lnurlCache.get(url) : undefined;
  if (hit && Date.now() - hit.at < LNURL_TTL_MS) return jsonResponse(hit.body, hit.status);
  const { status, body } = await getLnurl(url, init);
  if (status !== 200) return jsonResponse(body, status);
  const problem = zapSpecProblem(body);
  if (problem) return jsonResponse(JSON.stringify({ status: "ERROR", reason: problem }), 400);
  if (cacheable) lnurlCache.set(url, { at: Date.now(), body, status });
  return jsonResponse(body, status);
}
ndk.httpFetch = zapFetch;

/**
 * LNURL の GET。Mac アプリでは、アプリ本体に頼む（画面から読むと CORS を許していないサーバーでは読めず、Zap の数を確かめられ
 * なかった。本体が行き先を確かめて、確かめた番地につなぐ）。つながらなかったときは投げる
 */
async function getLnurl(url: string, init?: RequestInit): Promise<{ status: number; body: string }> {
  const viaDesktop = desktop()?.lnurlGet;
  if (viaDesktop) {
    const got = await viaDesktop(url);
    if (!got || typeof got.status !== "number" || typeof got.body !== "string" || got.status < 200 || got.status > 599) throw new Error(t("相手の Lightning アドレスにつながりません"));
    if (got.body.length > LNURL_MAX_BYTES) throw new Error(t("相手の Lightning アドレスの返事が大きすぎます"));
    return got;
  }
  // 転送（redirect）で家の中の機械に向けられないよう、転送は受けない
  const res = await fetchNoRedirect(url, { ...init, signal: init?.signal ?? timeoutSignal(8000) });
  return { status: res.status, body: await readLimited(res) };
}

type Sign = (this: NDKEvent, signer?: NDKSigner, opts?: { skipContentTagging?: boolean }) => Promise<string>;
const originalSign = NDKEvent.prototype.sign as Sign;
/**
 * Zap のリクエスト（kind 9734）は、ひとことの中の nostr:npub… から p タグを足さない。NDK は署名のたびに本文から p タグを足し、
 * 「p タグはちょうど 1 つ」（NIP-57）を守らない Zap になって、相手のサーバーに断られていた
 */
(NDKEvent.prototype as unknown as { sign: Sign }).sign = function (this: NDKEvent, signer, opts) {
  return originalSign.call(this, signer, this.kind === 9734 ? { ...opts, skipContentTagging: true } : opts);
};

type ZapperInternals = {
  getLnInvoice: (zapRequest: NDKEvent, amount: number, data: { callback?: unknown; nostrPubkey?: unknown; minSendable?: unknown; maxSendable?: unknown }) => Promise<string | null>;
  getZapSplits: () => { pubkey: string; amount: number }[];
};

/**
 * Zap のリクエストの id → 受領に署名する鍵（相手の LNURL の nostrPubkey）。ウォレットなしで払うとき（請求書を渡す）に、
 * 届いた受領が本当に相手のサーバーのものかを確かめるため。少しだけ覚える
 */
const providerOfRequest = new Map<string, string>();

/**
 * 請求書の取得（NDK の getLnInvoice）も zapFetch と同じ守りで取りに行く。NDK はふつうの fetch で取りに行き、
 * 転送（家の中の機械に向けられることがある）を受け、返事の大きさにも上限がなかった。
 * - 頼む額が、相手のサーバーの受け付ける範囲（minSendable〜maxSendable）の中か、頼む前に確かめる
 * - 返ってきた請求書の description_hash が、送った Zap リクエストの文字列の SHA-256 と同じか確かめる（NIP-57 付録 B）。
 *   違えば、ほかの支払いのための請求書なので払わない
 */
(NDKZapper.prototype as unknown as ZapperInternals).getLnInvoice = async function (zapRequest, amount, data) {
  const callback = data?.callback;
  if (!isPublicHttps(callback)) throw new Error(t("相手の Lightning アドレスの請求書の取り先が安全ではありません"));
  const range = sendableProblem(data, amount);
  if (range === "low") throw new Error(t("相手の Lightning アドレスが受け取れる額より少ないので、送れません"));
  if (range === "high") throw new Error(t("相手の Lightning アドレスが受け取れる額より多いので、送れません"));
  const request = JSON.stringify(zapRequest.rawEvent());
  const nostr = encodeURIComponent(request);
  const url = `${callback}${callback.includes("?") ? "&" : "?"}amount=${Math.round(amount)}&nostr=${nostr}`;
  const res = await fetchNoRedirect(url, { signal: timeoutSignal(15_000) });
  const body = await readLimited(res);
  if (res.status !== 200) throw new Error(t("相手の Lightning アドレスが請求書を出しませんでした（{status}）", { status: res.status }));
  let pr: unknown;
  try {
    pr = (JSON.parse(body) as { pr?: unknown }).pr;
  } catch {
    throw new Error(t("相手の Lightning アドレスの返事が読めません"));
  }
  if (typeof pr !== "string" || pr.length > 4096) throw new Error(t("相手の Lightning アドレスの返事に請求書がありません"));
  if (!invoiceDescribes(pr, request)) throw new Error(t("相手のサーバーが、この Zap のものではない請求書を返しました。支払いはしていません"));
  if (typeof data.nostrPubkey === "string" && /^[0-9a-f]{64}$/.test(data.nostrPubkey) && zapRequest.id) {
    providerOfRequest.set(zapRequest.id, data.nostrPubkey);
    if (providerOfRequest.size > 50) providerOfRequest.delete(providerOfRequest.keys().next().value as string);
  }
  return pr;
};

/** 受領に署名する鍵（getLnInvoice で覚えたもの） */
export const zapProviderOfRequest = (requestId: string) => providerOfRequest.get(requestId);

/** Zap を分ける先（投稿の zap タグ、NIP-57 付録 G）は、この数まで。それより多い・形のおかしい投稿には送らない */
export const MAX_ZAP_SPLITS = 8;

export type ZapSplit = { pubkey: string; weight: number };

const WEIGHT = /^\d{1,6}(\.\d{1,6})?$/;

/**
 * 投稿の zap タグ（受け取りを何人かで分ける）を読む。NIP-57 付録 G の ["zap", 公開鍵, リレー, 重み] と、
 * 前の形の ["zap", 公開鍵, 重み]（リレーの欄がない）を読む。重みが 0 のものは数えない。
 * zap タグがない・重みのあるものがないときは空。形のおかしいもの（公開鍵でない・重みが読めない・多すぎる）があれば投げる。
 * （NDK は重みを 3 つ目の欄から読み、付録 G どおりの投稿ではリレーの URL を重みとして読んで、正しく分けられなかった）
 */
export function readZapSplits(event: NDKEvent): ZapSplit[] {
  const tags = event.tags.filter((t) => t[0] === "zap");
  if (tags.length === 0) return [];
  if (tags.length > MAX_ZAP_SPLITS) throw new Error(t("この投稿は Zap を {n} 人に分けるようになっているので、送れません", { n: tags.length }));
  const out: ZapSplit[] = [];
  for (const tag of tags) {
    const legacy = tag.length === 3 && WEIGHT.test(tag[2] ?? "");
    // 重みの欄がない・空のものは、分ける先に数えない（Amethyst と同じ）
    const raw = (legacy ? tag[2] : tag[3]) ?? "0";
    if (!/^[0-9a-f]{64}$/.test(tag[1] ?? "") || !WEIGHT.test(raw === "" ? "0" : raw)) {
      throw new Error(t("この投稿の Zap の分け方が読めないので、送れません"));
    }
    const weight = Number(raw || "0");
    if (weight > 0) out.push({ pubkey: tag[1], weight });
  }
  return out;
}

/** 分けた金額（ミリサトシ。1 sats 単位に切り捨てる。払えない端数の請求書を作らない） */
function splitAmounts(target: NDKEvent | NDKUser, msat: number): { pubkey: string; amount: number }[] {
  const splits = "kind" in target ? readZapSplits(target) : [];
  if (splits.length === 0) return [{ pubkey: target.pubkey, amount: msat }];
  const total = splits.reduce((n, s) => n + s.weight, 0);
  return splits.map((s) => ({ pubkey: s.pubkey, amount: Math.floor((s.weight / total) * (msat / 1000)) * 1000 }));
}

(NDKZapper.prototype as unknown as ZapperInternals).getZapSplits = function (this: NDKZapper) {
  const msat = this.unit === "msat" ? this.amount : this.amount * 1000;
  return splitAmounts(this.target, msat).filter((s) => s.amount > 0);
};

/** Zap の画面を開いたとき・⚡ を長押ししたとき：相手の LNURL を先に取りに行く（押してから待たないように） */
export function prefetchZap(lud16?: string | null) {
  if (typeof lud16 !== "string" || !lud16.includes("@") || lud16.startsWith("LNURL")) return;
  const [name, domain] = lud16.split("@");
  if (!name || !domain || /[/?#\s]/.test(domain)) return;
  // 他人が書いたアドレスなので、壊れた文字で投げない（Zap の画面を開いたときに呼ばれる）
  const who = safeEncode(name);
  if (!who) return;
  void zapFetch(`https://${domain}/.well-known/lnurlp/${who}`).catch(() => {});
}

/**
 * Lightning アドレス（lud16）の Zap の受領に署名する鍵（nostrPubkey）。読めなければ undefined（問い合わせの失敗）、
 * Zap に対応していなければ null
 */
export async function zapProviderPubkey(lud16: string): Promise<string | null | undefined> {
  const [name, domain] = lud16.split("@");
  if (!name || !domain || /[/?#\s@]/.test(domain)) return null;
  return zapProviderAt(`https://${domain}/.well-known/lnurlp/${encodeURIComponent(name)}`);
}

/** 古い形の Lightning アドレス（lud06。LNURL の bech32）の、Zap の受領に署名する鍵。読めない・https でないものは null */
export async function zapProviderPubkeyOfLud06(lud06: string): Promise<string | null | undefined> {
  const url = decodeLud06(lud06);
  if (!url || !isPublicHttps(url)) return null;
  return zapProviderAt(url);
}

async function zapProviderAt(url: string): Promise<string | null | undefined> {
  try {
    const res = await zapFetch(url);
    if (res.status === 400) return null;
    if (res.status !== 200) return undefined;
    const spec = (await res.json()) as { nostrPubkey?: string };
    return spec.nostrPubkey ?? null;
  } catch {
    return undefined;
  }
}

export type ZapStep = "invoice" | "pay" | "done";

export type ZapOptions = {
  /**
   * 名前を出さずに送る（NIP-57 の匿名の Zap）。Zap のリクエスト（kind 9734）を、その場で作った使い捨ての鍵で署名し、
   * ["anon"] を付ける。相手には、だれが送ったかわからない（ひとことは見える）。暗号化した「非公開の Zap」は作らない
   */
  anon?: boolean;
};

/** Zap のリクエストに署名する人。名前を出さないときは、1 回ごとに新しい使い捨ての鍵 */
function zapSignerOf(opts?: ZapOptions): { signer?: NDKSigner; tags?: string[][] } {
  if (!opts?.anon) return {};
  return { signer: NDKPrivateKeySigner.generate(), tags: [["anon"]] };
}

function requireZapSigner(opts?: ZapOptions) {
  if (!opts?.anon && !ndk.signer) throw new Error(t("署名方式でログインすると使えます（「名前を出さずに送る」なら、このままでも送れます）"));
}

/**
 * 相手のサーバーが返した請求書の金額が、頼んだ金額とぴったり同じか。違えば払わない・渡さない
 * （21 sats の Zap に 10 万 sats の請求書を返されても払わない）
 */
function checkInvoiceAmount(pr: string, amount: number, sats: number) {
  const msat = invoiceMsat(pr);
  if (msat === undefined || msat !== amount || msat > sats * 1000) {
    throw new Error(t("相手のサーバーが、頼んだ金額と違う請求書を返しました。支払いはしていません"));
  }
}

/** Zap を送る（NIP-57）。target は投稿か人。onStep で進み具合（請求書の取得 → 支払い）を知らせる */
export async function sendZap(
  target: NDKEvent | NDKUser,
  sats: number,
  comment: string,
  onStep?: (s: ZapStep) => void,
  opts?: ZapOptions,
): Promise<void> {
  requireZapSigner(opts);
  const key = "kind" in target ? target.id : target.pubkey;
  if (sending.has(key)) throw new Error(t("この相手への Zap を送っているところです"));
  const since = uncertain.get(key);
  if (since && Date.now() - since < UNCERTAIN_MS) {
    uncertain.delete(key);
    throw new Error(t("前の Zap が届いたか、まだわかりません。ウォレットの履歴を確かめて、届いていなければもう一度押してください"));
  }
  setSending(key, true);
  // 「送っている最中」は、NDK の Zap が本当に終わるまで外さない（時間切れのあとも NDK は動き続けるので、
  // すぐ押し直すと、遅れて払った分と二重になる）
  let release: () => void = () => {
    setSending(key, false);
  };
  try {
    await zapOnce(
      target,
      sats,
      comment,
      key,
      onStep,
      (settled) => {
        release = () => {};
        void settled.finally(() => setSending(key, false));
      },
      opts,
    );
  } finally {
    release();
  }
}

async function zapOnce(
  target: NDKEvent | NDKUser,
  sats: number,
  comment: string,
  key: string,
  onStep: ((s: ZapStep) => void) | undefined,
  /** NDK の Zap を始めたら、終わるときの Promise を渡す */
  started: (settled: Promise<unknown>) => void,
  opts?: ZapOptions,
): Promise<void> {
  const w = await walletForUse();
  if (!w) throw new Error(t("ウォレットがつながっていません。設定から NWC でつないでください"));

  await assertGenuineZapTarget(target);
  checkZapSplits(target, sats);
  onStep?.("invoice");
  const addresses = await zapAddresses(target);
  // 時間切れで「終わりませんでした」と知らせたあとは、遅れて請求書が届いても払わない
  let abandoned = false;
  // 本当に払えた額（ミリ sats）。分けた Zap で一部の相手だけに払えたとき、頼んだ額全部を払ったことにしない
  let paidMsat = 0;
  const zapper = checkedZapper(target, sats, addresses, {
    comment: comment.trim() || undefined,
    ...zapSignerOf(opts),
    lnPay: async (payment) => {
      if (abandoned) throw new Error(t("時間切れのあとなので払いませんでした"));
      checkInvoiceAmount(payment.pr, payment.amount, sats);
      onStep?.("pay");
      const done = await payChecked(w, payment.pr, key);
      paidMsat += payment.amount;
      return done;
    },
  });
  // 署名（リモート署名なら署名アプリ）・請求書の取得・支払いのどこかで止まっても、待ち続けない
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abandoned = true;
      uncertain.set(key, Date.now());
      reject(new Error(t("Zap が終わりませんでした。署名アプリとウォレットを確かめてください")));
    }, 90_000);
  });
  const running = zapper.zap(["nip57"]);
  started(running);
  const results = await Promise.race([running, timeout]).finally(() => clearTimeout(timer));
  const errors = [...results.values()].filter((r): r is Error => r instanceof Error);
  const paid = [...results.values()].some((r) => r && !(r instanceof Error));
  if (!paid) throw errors[0] ?? new Error(t("支払いを確認できませんでした"));
  // 数・演出に出すのは、本当に払えた分の合計
  const sent = Math.floor(paidMsat / 1000) || sats;

  onStep?.("done");
  if ("kind" in target) {
    markReacted(target.id);
    // 払えたので、⚡ のボタンから「+21」を浮かべる
    markZapped(target.id, sent);
    // 名前を出さない Zap の受領は、使い捨ての鍵が送ったことになり「自分の Zap」と照らし合わせられない。
    // 先に足すと、あとで届く受領と二重に数えるので、受領が届くのを待つ
    if (!opts?.anon) bumpZapStats(target.id, sent);
  }
  // 端末内の統計（lib/localStats.ts）：払えた Zap を数える
  recordZapOut(useAccount.getState().pubkey, sent);
  // 支払いが済んでから、広場に稲妻を出す（失敗・取り消しでは出さない）
  emitPlazaFx({ kind: "zap", eventId: "kind" in target ? target.id : undefined, pubkey: target.pubkey, sats: sent, at: Date.now() });
  // 残高の取り直しは待たない
  void refreshBalance();
}

/** ウォレットなしで払うときの、1 つの請求書（Zap を分けた投稿では、分けた先ごとに 1 つ） */
export type ZapInvoice = {
  /** 請求書（BOLT11） */
  pr: string;
  sats: number;
  /** 受け取る人 */
  recipient: string;
  /** Zap のリクエストの id（届いた受領と照らし合わせる） */
  requestId: string;
  /** 受領が届くリレー（Zap のリクエストの relays） */
  relays: string[];
  /** 受領に署名する鍵（相手の LNURL の nostrPubkey） */
  provider?: string;
  /** Zap した投稿 */
  eventId?: string;
  /** 請求書を受け取った時刻（秒） */
  at: number;
};

/**
 * ウォレットをつないでいないとき：Zap の請求書（Zap のリクエストつき）を受け取るだけで、払わない。
 * 払うのはウォレットのアプリ（lightning:）・コピー・QR コード。払えたかは、届いた受領（kind 9735）で知る（zapWatch.ts）。
 * 金額の確かめ・時間切れのあとは使わない（abandoned）は、つないだウォレットで払うときと同じ
 */
export async function requestZapInvoices(
  target: NDKEvent | NDKUser,
  sats: number,
  comment: string,
  opts?: ZapOptions,
): Promise<{ invoices: ZapInvoice[]; failed: string[] }> {
  requireZapSigner(opts);
  await assertGenuineZapTarget(target);
  checkZapSplits(target, sats);
  const addresses = await zapAddresses(target);
  const invoices: ZapInvoice[] = [];
  let abandoned = false;
  const zapper = checkedZapper(target, sats, addresses, {
    comment: comment.trim() || undefined,
    ...zapSignerOf(opts),
    lnPay: async (payment) => {
      if (abandoned) throw new Error(t("時間切れのあとなので使いませんでした"));
      checkInvoiceAmount(payment.pr, payment.amount, sats);
      const request = payment.nip57ZapRequest;
      if (!request?.id) throw new Error(t("Zap のリクエストを作れませんでした"));
      const relays = (request.tags.find((t) => t[0] === "relays") ?? []).slice(1, 5).filter((u) => typeof u === "string" && u.length < 200);
      invoices.push({
        pr: payment.pr,
        sats: Math.floor(payment.amount / 1000),
        recipient: payment.recipientPubkey,
        requestId: request.id,
        relays,
        provider: zapProviderOfRequest(request.id),
        eventId: "kind" in target ? target.id : undefined,
        at: Math.floor(Date.now() / 1000),
      });
      // 払ってはいない（請求書を受け取っただけ）。NDK には「この分は済んだ」と返す
      return { preimage: "" };
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abandoned = true;
      reject(new Error(t("請求書を受け取れませんでした。署名アプリと、相手の Lightning アドレスを確かめてください")));
    }, 60_000);
  });
  const results = await Promise.race([zapper.zap(["nip57"]), timeout]).finally(() => clearTimeout(timer));
  const failed = [...results.values()].filter((r): r is Error => r instanceof Error).map((e) => e.message);
  if (invoices.length === 0) throw new Error(failed[0] ?? t("請求書を受け取れませんでした"));
  return { invoices, failed };
}

/**
 * 投稿の zap タグ（受け取りを何人かで分ける）を確かめる。数が多すぎる・重みが読めないと、
 * 1 sats 未満に分かれて払えない請求書ができたり、署名をたくさん頼むことになる
 */
function checkZapSplits(target: NDKEvent | NDKUser, sats: number) {
  if (!("kind" in target)) return;
  const splits = readZapSplits(target);
  if (splits.length <= 1) return;
  if (splitAmounts(target, sats * 1000).some((p) => p.amount < 1000)) {
    throw new Error(t("この投稿は Zap を {n} 人で分けます。1 人 1 sats 以上になるよう、金額を増やしてください", { n: splits.length }));
  }
}

/**
 * Zap する投稿の署名を確かめる。受け取る人（作者・zap タグの分ける先）は投稿の中身から決まるので、
 * 偽の投稿（だれかの名前で、zap タグを自分 100% にしたもの）に送ると、そのまま偽物を作った人に払ってしまう
 */
async function assertGenuineZapTarget(target: NDKEvent | NDKUser) {
  if (!("kind" in target)) return;
  if (!(await verified(target))) throw new Error(t("この投稿の署名が確かめられないので、Zap を送りませんでした（偽の投稿かもしれません）"));
}

/** 投稿の zap タグで、作者のほかの人にも分ける（または作者のほかの人だけに送る）か。読めない形も「分ける」とする */
export function splitsToOthers(event: NDKEvent): boolean {
  try {
    return readZapSplits(event).some((s) => s.pubkey !== event.pubkey);
  } catch {
    return true;
  }
}

/** 宛先の Lightning アドレスを読めなかったわけ（分ける先ごとに覚えて、その分だけ失敗にする） */
type AddressResult = LightningAddress | Error;

/**
 * 受け取る人ごとの Lightning アドレス。署名を確かめたいちばん新しい kind 0 から読み（verifiedProfile.ts）、
 * Zap はこのアドレスにだけ払う（checkedZapper）。前は確かめた kind 0 とは別に、NDK が宛先を読み直していて
 * （端末のキャッシュの profiles 表・確かめていない fetchEvent）、偽の新しいプロフィールの lud16 に払うことがあった。
 * だれのアドレスも読めなければ投げる
 */
async function zapAddresses(target: NDKEvent | NDKUser): Promise<Map<string, AddressResult>> {
  const splits = "kind" in target ? readZapSplits(target).map((s) => s.pubkey) : [];
  const pubkeys = [...new Set(splits.length > 0 ? splits : [target.pubkey])];
  const entries = await Promise.all(
    pubkeys.map(async (pubkey): Promise<[string, AddressResult]> => {
      try {
        const address = lightningAddressOf((await newestVerifiedProfile(pubkey))?.profile);
        return [pubkey, address ?? new Error(t("相手のプロフィール（署名を確かめたもの）に Lightning アドレスがないので、Zap を送れません"))];
      } catch (e) {
        return [
          pubkey,
          e instanceof ProfileLookupError
            ? new Error(t("相手のプロフィールを読み込めないので、Zap を送りませんでした。通信を確かめて、もう一度押してください"))
            : new Error(t("相手のプロフィールを読み込めないので、Zap を送りませんでした")),
        ];
      }
    }),
  );
  const addresses = new Map(entries);
  const usable = [...addresses.values()].filter((a): a is LightningAddress => !(a instanceof Error));
  if (usable.length === 0) throw [...addresses.values()].find((a): a is Error => a instanceof Error) ?? new Error(t("Zap を送れません"));
  return addresses;
}

type ZapperOptions = ConstructorParameters<typeof NDKZapper>[3];
type SplitInternals = {
  zapSplit: (split: { pubkey: string; amount: number }) => Promise<unknown>;
  zapNip57: (split: { pubkey: string; amount: number }, data: LightningAddress) => Promise<unknown>;
};

/**
 * 宛先を zapAddresses で読んだアドレスに決めた NDKZapper。NDK の zapSplit は宛先のプロフィールを読み直し
 * （確かめていない）、失敗したわけも捨てて「All zap attempts failed」にしていた。ここでは読んだアドレスにだけ、
 * Lightning アドレスの Zap（NIP-57）で払い、失敗したわけをそのまま返す
 */
function checkedZapper(target: NDKEvent | NDKUser, sats: number, addresses: Map<string, AddressResult>, opts: ZapperOptions): NDKZapper {
  const zapper = new NDKZapper(target, sats * 1000, "msat", opts);
  const inner = zapper as unknown as SplitInternals;
  inner.zapSplit = async (split) => {
    const address = addresses.get(split.pubkey);
    if (!address) throw new Error(t("Zap の宛先を確かめられませんでした"));
    if (address instanceof Error) throw address;
    try {
      return await inner.zapNip57(split, address);
    } catch (e) {
      throw new Error(zapErrorText(e));
    }
  };
  return zapper;
}

/**
 * NDK が LNURL の問い合わせで投げる英語の文（「Unable to fetch zap endpoint …」）を、日本語のわけにする。
 * zapFetch が断ったときは、返事の reason（日本語）をそのまま使う
 */
function zapErrorText(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  if (!message.startsWith("Unable to fetch zap endpoint")) return message;
  const reason = message.match(/"reason"\s*:\s*"([^"]{1,200})"/)?.[1];
  return reason ?? t("相手の Lightning アドレスに問い合わせられませんでした");
}

/**
 * つないだ（または保存してある）ウォレットがあるか。投稿の請求書の「払う」で、ウォレットのアプリに渡すかを決める。
 * つなぎに行かずに答える（保存してあるウォレットが返事をしなくても、押してから待たせない）
 */
export async function hasWallet(): Promise<boolean> {
  const status = useWallet.getState().status;
  if (currentWallet() || status === "loading") return true;
  if (status === "error") return false;
  const pubkey = me();
  if (!pubkey) return false;
  return !!(await secrets.get(keyOf(pubkey)).catch(() => null)) || !!(await secrets.get(LEGACY_KEY).catch(() => null));
}

/** 投稿に貼られたライトニングの請求書（BOLT11）を NWC のウォレットで払う */
export async function payInvoice(pr: string): Promise<void> {
  const w = await walletForUse();
  if (!w) throw new Error(t("ウォレットがつながっていません。設定から NWC でつないでください"));
  if (!invoiceMsat(pr)) throw new Error(t("金額が入っていない請求書は払えません"));
  await payChecked(w, pr, pr);
  refreshBalance();
}

/**
 * 請求書を払い、ウォレットの返した preimage がその請求書の支払いの証拠になっているかを確かめる。
 * 返事がない・証拠が合わないときは、払えたかどうかわからないので、同じ相手（key）へすぐ払い直さないよう印を付ける
 */
async function payChecked(w: NDKNWCWallet, pr: string, key: string): Promise<{ preimage: string }> {
  let result: { preimage?: string } | undefined;
  try {
    result = await w.lnPay({ pr });
  } catch (e) {
    if (e instanceof NwcTimeoutError) {
      uncertain.set(key, Date.now());
      throw new Error(t("ウォレットから返事がありません。払えたかどうかわからないので、ウォレットの履歴を確かめてください"));
    }
    throw e;
  }
  if (!result || !preimageMatches(pr, result.preimage)) {
    uncertain.set(key, Date.now());
    throw new Error(t("ウォレットの返事が、この請求書の支払いと合いません。払えたかどうか、ウォレットの履歴を確かめてください"));
  }
  return { preimage: result.preimage as string };
}

/** ウォレットの記録の 1 行（NIP-47 の list_transactions） */
export type WalletTx = {
  id: string;
  dir: "in" | "out";
  sats: number;
  /** 払った手数料（sats） */
  fee?: number;
  /** 済んだ時刻（なければ作った時刻。秒） */
  at: number;
  /** 説明（請求書に書いてあったもの。他人が書いた文なので見えない文字を消す） */
  note?: string;
  pending: boolean;
};

/** ウォレットが記録（list_transactions）に答えると言っているか */
export const canListTransactions = (methods?: string[]) => !!methods?.includes("list_transactions");

/** 最近の出入り（新しい順）。ウォレットが答えなかったら投げる */
export async function listWalletTransactions(limit = 20): Promise<WalletTx[]> {
  const w = await walletForUse();
  if (!w) throw new Error(t("ウォレットがつながっていません"));
  const res = await nwcRequest(w, "list_transactions", { limit });
  const list = (res.result as { transactions?: unknown } | undefined)?.transactions;
  if (!Array.isArray(list)) return [];
  const out = new Map<string, WalletTx>();
  for (const raw of list.slice(0, 100)) {
    if (!raw || typeof raw !== "object") continue;
    const t = raw as Record<string, unknown>;
    const dir = t.type === "incoming" ? "in" : t.type === "outgoing" ? "out" : null;
    const msat = typeof t.amount === "number" && Number.isFinite(t.amount) && t.amount >= 0 && t.amount < 21e17 ? t.amount : null;
    const settled = typeof t.settled_at === "number" && Number.isFinite(t.settled_at) ? t.settled_at : undefined;
    const created = typeof t.created_at === "number" && Number.isFinite(t.created_at) ? t.created_at : undefined;
    const at = settled ?? created;
    // 払われなかった・期限の切れた請求書は出さない
    if (!dir || msat === null || at === undefined || t.state === "failed" || t.state === "expired") continue;
    const hash = typeof t.payment_hash === "string" && /^[0-9a-f]{64}$/i.test(t.payment_hash) ? t.payment_hash.toLowerCase() : undefined;
    const id = hash ? `${dir}:${hash}` : `${dir}:${at}:${msat}`;
    const fee = typeof t.fees_paid === "number" && Number.isFinite(t.fees_paid) && t.fees_paid > 0 ? Math.ceil(t.fees_paid / 1000) : undefined;
    const note = typeof t.description === "string" ? cleanName(t.description.slice(0, 400)) || undefined : undefined;
    out.set(id, { id, dir, sats: Math.floor(msat / 1000), fee, at, note, pending: t.state === "pending" });
  }
  return [...out.values()].sort((a, b) => b.at - a.at).slice(0, limit);
}
