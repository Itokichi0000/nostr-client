// リモート署名（NIP-46）。NDK の NDKNip46Signer をそのまま使うとうまくいかないところを、ここで補う：
// 1. bunker:// の読み取り：NDK は new URL() で読むが、iPhone の URL（React Native）は http(s) でないとホスト名を読めず、
//    署名アプリの公開鍵が空になって「Bunker pubkey not set」で必ず失敗していた。ここで自分で読む
// 2. 接続の返事：NIP-46 では connect の返事は "ack" か secret。NDK は nostrconnect:// では secret しか待たず
//    bunker:// では "ack" しか受けない（secret を返す署名アプリでは失敗する）。bunker:// では両方を受ける
//    （nostrconnect:// は NIP-46 のとおり secret だけ。ほかの人が署名アプリを名乗れないように）。
//    connect の最初の引数も、NIP-46 のとおり署名アプリの公開鍵にする（NDK は空の文字列を送っていた）
// 3. 返事を待つ上限：get_public_key・接続に上限がなく、署名アプリが黙ると永遠に待っていた
// 4. 裏から戻ったとき：NIP-46 のやり取りは NDK の別のリレーの集まり（rpc の pool）を使い、アプリのつなぎ直し（reconnect.ts）の外にある。
//    iPhone で署名アプリへ切り替えて戻ると、接続が切れて購読も消え、署名・復号の返事（保存されない ephemeral の kind 24133）を受け取れなかった。
//    返事が来ないまま 12 秒たった・アプリに戻った・回線が戻ったら、リレーにつなぎ直して購読を作り直し、待っている頼みごとを 1 回だけ送り直す
// 5. nostrconnect:// のリレーは 1 つだけだった。いくつか書く（署名アプリがどれか 1 つに届けばよい）
// 6. 暗号化の方式：NDK は、だれからでも NIP-04 の形のイベントが届くと、以後の頼みを NIP-04 で送るように切り替えていた
//    （だれでも弱い方式に落とせ、NIP-44 だけの署名アプリとは話せなくなった）。署名アプリ本人の返事の方式だけに合わせる
// 7. 署名アプリが「このリレーに移って」（switch_relays）と言ったリレーも、使ってよい形か確かめてから移る
// 8. nostrconnect:// の secret は、暗号に使える乱数で作る（NDK は Math.random）
import { NDKEvent, NDKNip46Signer, NDKNostrRpc, NDKRelayStatus, type NDKRelay, type NDKRpcResponse, type NDKSigner, type NDKSubscription, type NDKUser } from "@nostr-dev-kit/ndk";
import type NDK from "@nostr-dev-kit/ndk";
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { AppState, Platform } from "react-native";

import { DEV_RELAY_URL } from "@/config/relays";
import { isPrivateHost } from "@/lib/relayUrl";
import { lookupNip05 } from "./nip05";
import { checkRelayNow, connectNow, reconnectStale } from "./relayHealth";
import { t } from "@/i18n";

/** 署名アプリとつなぐ（承認する）のを待つ上限 */
export const CONNECT_WAIT_MS = 120_000;
/** 公開鍵を聞くなど、すぐ返ってくるはずの返事を待つ上限 */
const QUICK_MS = 20_000;
/** 返事がこれだけ来なければ、つなぎ直して送り直す */
const STALE_MS = 12_000;
/** 署名・暗号化の頼みを覚えておく時間（呼んだ側が待つのは 45 秒まで。signers.ts の SIGNER_TIMEOUT_MS） */
const KEEP_REQUEST_MS = 50_000;
/** これより長く裏にいて戻ったら、署名アプリとの接続を作り直す */
const IDLE_MS = 30_000;
/** 購読の始まり（EOSE）を待つ上限。リレーが EOSE を返さなくても、購読は動いているので先へ進む */
const LISTEN_WAIT_MS = 6000;
const HEX64 = /^[0-9a-f]{64}$/i;

/** NDKNip46Signer の、型では private になっているところ */
type Internals = {
  _user?: NDKUser;
  subscription?: NDKSubscription;
  nostrConnectSecret?: string;
  userPubkey?: string | null;
  bunkerPubkey?: string;
  secret?: string | null;
  relayUrls?: string[];
  rpc: NDKNostrRpc;
  ndk: NDK;
  switchRelays: () => Promise<void>;
};
const inner = (s: NDKNip46Signer) => s as unknown as Internals;
type RpcInternals = { ndk: NDK; signer: NDKSigner; relaySet: unknown; pool?: { relays: Map<string, NDKRelay> }; encryptionType: "nip04" | "nip44" };
const rpcInner = (r: NDKNostrRpc) => r as unknown as RpcInternals;

export class Nip46Error extends Error {}

// ─── bunker:// を読む ───────────────────────────────────────

export type BunkerInfo = { pubkey: string; relays: string[]; secret?: string };

const DEV_HOST = DEV_RELAY_URL.match(/^wss?:\/\/([^/:?#]+)/i)?.[1]?.toLowerCase();

/** NIP-46 のやり取りに使ってよいリレー（wss://。ws:// はこのパソコンと、開発リレーのパソコンだけ） */
export function isNip46Relay(url: string): boolean {
  if (typeof url !== "string" || url.length > 200) return false;
  if (/^wss:\/\/[^\s/?#]+[^\s]*$/i.test(url)) return true;
  const host = url.match(/^ws:\/\/(\[::1\]|[^\s/:?#]+)(:\d+)?\/?$/i)?.[1]?.toLowerCase();
  return !!host && (host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === DEV_HOST);
}

/**
 * bunker://<署名アプリの公開鍵>?relay=wss://…&relay=…&secret=… を読む（読めなければ null）。
 * URL を new URL() に渡さない（iPhone では読めない）
 */
export function parseBunkerUri(input: string): BunkerInfo | null {
  const m = input.trim().match(/^bunker:\/\/([0-9a-f]{64})\/?(?:\?([^#]*))?$/i);
  if (!m) return null;
  const relays: string[] = [];
  let secret: string | undefined;
  for (const part of (m[2] ?? "").split("&")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq);
    let value: string;
    try {
      value = decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " ")).trim();
    } catch {
      continue;
    }
    if (key === "relay" && isNip46Relay(value) && !relays.includes(value) && relays.length < 6) relays.push(value);
    else if (key === "secret" && value) secret = value.slice(0, 200);
  }
  if (relays.length === 0) return null;
  return { pubkey: m[1].toLowerCase(), relays, secret };
}

// ─── 頼みごとを覚えておき、返事がなければ送り直す ─────────────────

type Pending = { event: NDKEvent; at: number; until: number; resent: boolean };
const pendingOf = new WeakMap<NDKNostrRpc, Map<string, Pending>>();
/** 署名アプリ本人の返事で確かめた暗号化の方式（確かめるまでは NIP-44） */
const schemeOf = new WeakMap<NDKNostrRpc, "nip04" | "nip44">();
const schemeOfContent = (content: string): "nip04" | "nip44" => (content.includes("?iv=") ? "nip04" : "nip44");
/** rpc → その署名者（購読を作り直すため） */
const signerOf = new WeakMap<NDKNostrRpc, NDKNip46Signer>();
const live = new Set<NDKNip46Signer>();
/**
 * 使い終わった（ログアウトした・承認待ちのまま閉じた）やり取り。このあとは、つなぎ直さず・頼み直さず・新しく頼まない
 * （前は、ログアウトのあとに 12 秒の見張りがつなぎ直して、署名・復号の頼みを署名アプリへ送り直していた）
 */
const dead = new WeakSet<NDKNostrRpc>();

/**
 * NDK の sendRequest と同じことをして、送ったイベントを覚えておく（返事が来たら忘れる）。
 * 返事が STALE_MS 来なければ、つなぎ直して 1 回だけ送り直す
 */
async function sendRequestTracked(
  this: NDKNostrRpc,
  remotePubkey: string,
  method: string,
  params: string[] = [],
  kind = 24133,
  cb?: (res: NDKRpcResponse) => void,
): Promise<NDKRpcResponse> {
  if (dead.has(this)) throw new Nip46Error(t("ログアウトした署名アプリには頼めません"));
  const rpc = rpcInner(this);
  const id = Math.random().toString(36).substring(7);
  const localUser = await rpc.signer.user();
  const remoteUser = rpc.ndk.getUser({ pubkey: remotePubkey });
  let pending = pendingOf.get(this);
  if (!pending) pendingOf.set(this, (pending = new Map()));
  const map = pending;
  const promise = new Promise<NDKRpcResponse>(() => {
    const handler = (response: NDKRpcResponse) => {
      // 頼んだ相手（署名アプリ）からの返事だけを受ける
      if (response.event.pubkey !== remotePubkey) {
        this.once(`response-${id}`, handler);
        return;
      }
      // 署名アプリ本人が使った暗号化の方式に合わせる（ほかの人のイベントでは変えない）
      schemeOf.set(this, schemeOfContent(response.event.content));
      if (response.result === "auth_url") {
        // 署名アプリが、ブラウザでの承認を求めている（返事はそのあとに来る）
        this.once(`response-${id}`, handler);
        this.emit("authUrl", response.error);
        return;
      }
      map.delete(id);
      cb?.(response);
    };
    this.once(`response-${id}`, handler);
  });
  const event = new NDKEvent(rpc.ndk, {
    kind,
    content: JSON.stringify({ id, method, params }),
    tags: [["p", remotePubkey]],
    pubkey: localUser.pubkey,
  });
  // NDK の encryptionType は、だれのイベントでも NIP-04 に切り替わるので使わない
  event.content = await rpc.signer.encrypt(remoteUser, event.content, schemeOf.get(this) ?? "nip44");
  await event.sign(rpc.signer);
  const at = Date.now();
  const keep = method === "connect" ? CONNECT_WAIT_MS : KEEP_REQUEST_MS;
  map.set(id, { event, at, until: at + keep, resent: false });
  // 呼んだ側がもう待っていない頼みは忘れる（あとで送り直して、署名アプリに古い確認を出さない）
  setTimeout(() => forgetRequest(this, id), keep);
  let reached: Set<NDKRelay> | undefined;
  try {
    reached = (await event.publish(rpc.relaySet as never)) as Set<NDKRelay>;
  } catch (e) {
    forgetRequest(this, id);
    throw e;
  }
  // どのリレーも受け取らなかった（つながっていない・黙って切れている）：12 秒待たずに、つなぎ直してすぐ送り直す。
  // 頼みは署名アプリに届いていないので、待っても返事は来ない（投稿・いいねのたびに 12 秒以上待つことがあった）
  if (reached && reached.size === 0 && map.has(id) && !dead.has(this)) void revive(this, "unsent");
  setTimeout(() => {
    const p = map.get(id);
    if (p && !p.resent && !dead.has(this)) void revive(this, "stale");
  }, STALE_MS);
  return promise;
}

function forgetRequest(rpc: NDKNostrRpc, id: string) {
  pendingOf.get(rpc)?.delete(id);
  (rpc as unknown as { removeAllListeners?: (event: string) => void }).removeAllListeners?.(`response-${id}`);
}

let patched = false;
function patchRpc() {
  if (patched) return;
  patched = true;
  (NDKNostrRpc.prototype as unknown as { sendRequest: typeof sendRequestTracked }).sendRequest = sendRequestTracked;
}
patchRpc();

const listening = new WeakMap<NDKNip46Signer, Promise<void>>();
const generation = new WeakMap<NDKNip46Signer, number>();

/**
 * 返事を受ける購読を作る。NDK の startListening はリレーの EOSE まで返らず、返事のないリレーでは永遠に待つので、
 * LISTEN_WAIT_MS で先へ進む（購読そのものは動いている）
 */
function listen(signer: NDKNip46Signer): Promise<void> {
  const s = inner(signer);
  if (s.subscription || dead.has(s.rpc)) return Promise.resolve();
  const running = listening.get(signer);
  if (running) return running;
  const gen = (generation.get(signer) ?? 0) + 1;
  generation.set(signer, gen);
  const job = (async () => {
    const localUser = await signer.localSigner.user();
    const started = s.rpc.subscribe({ kinds: [24133], "#p": [localUser.pubkey] });
    // EOSE が来たら、作った購読を覚える（作り直したあとに来た古いもの・使い終わったあとに来たものは止める）
    void started.then((sub) => {
      if (dead.has(s.rpc)) sub.stop();
      else if (generation.get(signer) === gen && !s.subscription) s.subscription = sub;
      else if (s.subscription !== sub) sub.stop();
    });
    await Promise.race([started, new Promise((r) => setTimeout(r, LISTEN_WAIT_MS))]);
  })().finally(() => {
    if (listening.get(signer) === job) listening.delete(signer);
  });
  listening.set(signer, job);
  return job;
}

/** 購読を作り直す（つなぎ直したあと） */
function relisten(signer: NDKNip46Signer): Promise<void> {
  const s = inner(signer);
  s.subscription?.stop();
  s.subscription = undefined;
  listening.delete(signer);
  generation.set(signer, (generation.get(signer) ?? 0) + 1);
  return listen(signer);
}

// NDK 自身（作り直し・switch_relays）が呼ぶ startListening も、上限のあるこちらにする
(NDKNip46Signer.prototype as unknown as { startListening: () => Promise<void> }).startListening = function (this: NDKNip46Signer) {
  return listen(this);
};

const reviving = new WeakMap<NDKNostrRpc, Promise<void>>();

/**
 * つなぎ直して購読を作り直し、返事の来ていない頼みごとを送り直す。
 * why：stale（返事が来ない）・resume（アプリに戻った・回線が戻った）・unsent（頼みをどのリレーも受け取らなかった）・
 * idle（しばらく裏にいて戻った。つながって見えても、iPhone は裏にいるあいだに接続が切れている）
 */
function revive(rpc: NDKNostrRpc, why: "stale" | "resume" | "unsent" | "idle"): Promise<void> {
  if (dead.has(rpc)) return Promise.resolve();
  const running = reviving.get(rpc);
  if (running) return running;
  const job = (async () => {
    const signer = signerOf.get(rpc);
    if (signer && !live.has(signer)) return;
    const pool = rpcInner(rpc).pool;
    for (const relay of pool?.relays.values() ?? []) {
      // つながっているはずなのに返事がない（受け取らない）接続は捨てる。切れているものはすぐつなぐ
      if (why !== "resume" && relay.status >= NDKRelayStatus.CONNECTED) reconnectStale(relay);
      else connectNow(relay);
    }
    if (signer) await relisten(signer).catch(() => {});
    // つなぎ直しているあいだにログアウトした
    if (dead.has(rpc)) return;
    const map = pendingOf.get(rpc);
    if (!map) return;
    const now = Date.now();
    for (const [id, p] of map) {
      // 古すぎる頼みごと（呼んだ側はもう待っていない）は捨てる
      if (now > p.until) {
        forgetRequest(rpc, id);
        continue;
      }
      if (p.resent && why === "stale") continue;
      // unsent の送り直しは数えない（そのあと返事が来なければ、12 秒の見張りがもう一度つなぎ直して送る）
      if (why !== "unsent") p.resent = true;
      p.event.publish(rpcInner(rpc).relaySet as never).catch(() => {});
    }
  })().finally(() => reviving.delete(rpc));
  reviving.set(rpc, job);
  return job;
}

/** アプリに戻ったとき・回線が戻ったときに、使っている署名者をつなぎ直す */
let watching = false;
function watchResume() {
  if (watching) return;
  watching = true;
  let hiddenAt = 0;
  AppState.addEventListener("change", (state) => {
    if (state !== "active") {
      hiddenAt ||= Date.now();
      return;
    }
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    // 署名アプリへ切り替えて承認して戻ってきた、などの短いあいだでもつなぎ直す。30 秒より長く裏にいたら、
    // つながって見える接続も作り直す（iPhone は裏にいるあいだに接続が切れ、気づくまで投稿・いいねの頼みが届かない）
    if (away > 1500) for (const s of live) void revive(s.rpc, away > IDLE_MS ? "idle" : "resume");
  });
  if (Platform.OS === "web" && typeof window !== "undefined")
    window.addEventListener("online", () => {
      for (const s of live) void revive(s.rpc, "resume");
    });
}

/** 署名アプリが「ブラウザで承認して」（auth_url）と言ってきたときに呼ぶもの（ログイン画面のほかは Services が置く） */
let authUrlHandler: ((url: string) => void) | null = null;
/** 署名アプリとのやり取りを確かめた時刻 */
let warmedAt = 0;

/**
 * 投稿画面を開いたとき：署名アプリとのやり取りのリレーが本当に返事をするかを、押す前に確かめておく
 * （iPhone は、しばらく使っていないあいだに接続が切れていることがある）。30 秒に 1 回まで
 */
export function warmRemoteSigners() {
  const now = Date.now();
  if (now - warmedAt < 30_000) return;
  warmedAt = now;
  for (const s of live) {
    if (dead.has(s.rpc)) continue;
    for (const relay of rpcInner(s.rpc).pool?.relays.values() ?? []) checkRelayNow(relay);
  }
}

export function onSignerAuthUrl(fn: ((url: string) => void) | null) {
  authUrlHandler = fn;
}
const authHandlerOf = new WeakMap<NDKNip46Signer, (url: string) => void>();
const listeningAuth = new WeakSet<NDKNostrRpc>();

/** auth_url で開いてよいもの（https だけ） */
const isAuthUrl = (url: unknown): url is string => typeof url === "string" && url.length <= 2048 && /^https:\/\/[^\s/?#]+/i.test(url);

/** この署名者を見張る（ログイン・起動時の作り直しのたびに呼ぶ）。onAuthUrl はログイン画面のもの */
export function track(signer: NDKNip46Signer, onAuthUrl?: (url: string) => void) {
  dead.delete(signer.rpc);
  signerOf.set(signer.rpc, signer);
  live.add(signer);
  if (onAuthUrl) authHandlerOf.set(signer, onAuthUrl);
  // 起動時に作り直した署名者でも、承認のページを知らせる（前はログイン画面のあいだだけで、ほかは黙って時間切れになっていた）
  if (!listeningAuth.has(signer.rpc)) {
    listeningAuth.add(signer.rpc);
    signer.rpc.on("authUrl", (url: unknown) => {
      if (!isAuthUrl(url)) return;
      (authHandlerOf.get(signer) ?? authUrlHandler)?.(url);
    });
  }
  watchResume();
}

/** 使い終わった署名者（ログアウト・承認待ちのまま閉じた） */
export function untrack(signer: NDKNip46Signer) {
  const rpc = signer.rpc;
  live.delete(signer);
  dead.add(rpc);
  // 待っている頼みごとを忘れる（あとで送り直さない）
  for (const id of [...(pendingOf.get(rpc)?.keys() ?? [])]) forgetRequest(rpc, id);
  pendingOf.delete(rpc);
  signerOf.delete(rpc);
  listening.delete(signer);
  generation.set(signer, (generation.get(signer) ?? 0) + 1);
  signer.stop();
  inner(signer).subscription = undefined;
  for (const relay of rpcInner(rpc).pool?.relays.values() ?? []) relay.disconnect();
}

// ─── つなぐ ───────────────────────────────────────────────

/** 署名アプリに頼んで、返事を待つ（上限つき） */
function ask(signer: NDKNip46Signer, method: string, params: string[], ms: number): Promise<NDKRpcResponse> {
  const s = inner(signer);
  return new Promise((resolve, reject) => {
    if (!s.bunkerPubkey) return reject(new Nip46Error(t("署名アプリの公開鍵がわかりません")));
    const timer = setTimeout(() => reject(new Nip46Error(t("署名アプリから返事がありません。署名アプリを開いて、つながっているか確かめてください"))), ms);
    s.rpc
      .sendRequest(s.bunkerPubkey, method, params, 24133, (res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Nip46Error(String(e)));
      });
  });
}

/** 署名アプリが返した断りの文を、読める形に */
function refusal(error: unknown): Nip46Error {
  const text = typeof error === "string" && error.trim() ? error.trim().slice(0, 160) : "";
  return new Nip46Error(text ? t("署名アプリが断りました（{reason}）", { reason: text }) : t("署名アプリが接続を断りました"));
}

/** つながったあと：使う人の公開鍵を聞き、署名アプリの決めたリレーに移る */
async function finishSetup(signer: NDKNip46Signer): Promise<void> {
  const s = inner(signer);
  const res = await ask(signer, "get_public_key", [], QUICK_MS);
  const pubkey = typeof res.result === "string" ? res.result.trim().toLowerCase() : "";
  if (res.error || !HEX64.test(pubkey)) throw new Nip46Error(t("署名アプリから公開鍵を受け取れませんでした"));
  s.userPubkey = pubkey;
  s._user = s.ndk.getUser({ pubkey });
  await switchRelaysSafely(signer);
}

/**
 * 署名アプリがリレーを替えたいと言えば替える（switch_relays。言わない署名アプリは 6 秒で先へ）。
 * 替える先は、使ってよい形のリレー（isNip46Relay）だけ。NDK の switchRelays は確かめずに移っていた
 */
async function switchRelaysSafely(signer: NDKNip46Signer): Promise<void> {
  const s = inner(signer);
  let res: NDKRpcResponse;
  try {
    res = await ask(signer, "switch_relays", [], 6000);
  } catch {
    return;
  }
  if (res.error || typeof res.result !== "string" || !res.result || res.result === "null") return;
  let list: unknown;
  try {
    list = JSON.parse(res.result);
  } catch {
    return;
  }
  if (!Array.isArray(list)) return;
  const relays = [...new Set(list.filter((u): u is string => typeof u === "string" && isNip46Relay(u)))].slice(0, 6);
  if (relays.length === 0 || (relays.length === (s.relayUrls ?? []).length && relays.every((u) => s.relayUrls?.includes(u)))) return;
  s.relayUrls = relays;
  s.rpc.updateRelays(relays);
  await relisten(signer).catch(() => {});
}

// NDK 自身（NIP-05 でつなぐとき）が呼ぶ switchRelays も、確かめるこちらにする
(NDKNip46Signer.prototype as unknown as { switchRelays: () => Promise<void> }).switchRelays = function (this: NDKNip46Signer) {
  return switchRelaysSafely(this);
};

/** bunker:// でつなぐ。perms は求める権限 */
export async function connectBunker(ndk: NDK, info: BunkerInfo, perms: string, onAuthUrl: (url: string) => void): Promise<NDKNip46Signer> {
  const signer = new NDKNip46Signer(ndk, false, undefined, info.relays);
  const s = inner(signer);
  s.bunkerPubkey = info.pubkey;
  s.secret = info.secret ?? null;
  s.relayUrls = info.relays;
  track(signer, onAuthUrl);
  try {
    await listen(signer);
    // NIP-46：connect の引数は [署名アプリの公開鍵, secret, 求める権限]
    const res = await ask(signer, "connect", [info.pubkey, info.secret ?? "", perms], CONNECT_WAIT_MS);
    if (res.error || (res.result !== "ack" && res.result !== info.secret)) throw refusal(res.error);
    await finishSetup(signer);
    // ログインのあとは、ふつうの知らせ（Services の onSignerAuthUrl）で承認のページを出す
    authHandlerOf.delete(signer);
    return signer;
  } catch (e) {
    untrack(signer);
    throw e;
  }
}

/**
 * name@example.com（NIP-05 で署名アプリを探す）でつなぐ。NDK に任せると、nostr.json に書かれたリレーを確かめずに使い、
 * 承認のページ（auth_url）も確かめずに開いていたので、ここで読んで bunker:// と同じ道（connectBunker）でつなぐ。
 * nostr.json は自分で取りに行く（https の公開の場所だけ・転送なし・大きさと時間の上限つき）
 */
export async function connectNip05(ndk: NDK, address: string, perms: string, onAuthUrl: (url: string) => void): Promise<NDKNip46Signer> {
  const m = address.trim().match(/^([a-z0-9._+-]{1,64})@([a-z0-9.-]{1,253})$/i);
  if (!m || !m[2].includes(".") || isPrivateHost(m[2])) throw new Nip46Error(t("name@example.com の形で入れてください"));
  const answer = await lookupNip05(address);
  if (!answer) throw new Nip46Error(t("{domain} で {name} の持ち主を確かめられませんでした", { domain: m[2].toLowerCase(), name: m[1].toLowerCase() }));
  const { pubkey, json } = answer;
  const table = json.nip46 && typeof json.nip46 === "object" ? (json.nip46 as Record<string, unknown>) : {};
  // 書き方は 2 通り：{ "<公開鍵>": [リレー…] }（NDK・nsec.app）と { "relays": [リレー…] }（NIP-46 の署名アプリの見つけ方）
  const urls = Object.hasOwn(table, pubkey) ? table[pubkey] : Object.hasOwn(table, "relays") ? table.relays : undefined;
  // 書かれたリレーは、bunker:// と同じく使ってよい形のものだけ（6 つまで）
  const relays = [...new Set((Array.isArray(urls) ? urls : []).filter((u): u is string => typeof u === "string" && isNip46Relay(u)))].slice(0, 6);
  if (relays.length === 0) throw new Nip46Error(t("この NIP-05 には、署名アプリのリレー（wss://…）が書かれていません。署名アプリの bunker:// を貼り付けてください"));
  return connectBunker(ndk, { pubkey, relays }, perms, onAuthUrl);
}

/** nostrconnect:// の接続を作る（まだつながっていない）。リレーはいくつでも URI に書く */
export function createNostrConnect(ndk: NDK, relays: string[], options: { name: string; perms: string; url?: string; image?: string }): NDKNip46Signer {
  // 接続の文字列（nostrconnect://）を作るのは NDK。書かれるリレーは 1 つ目だけなので、残りを足す
  const signer = new NDKNip46Signer(ndk, undefined, undefined, relays, options);
  // secret は、暗号に使える乱数で作り直す（NDK は Math.random で作る。だれかに当てられると、署名アプリになりすまされる）
  const secret = bytesToHex(randomBytes(16));
  inner(signer).nostrConnectSecret = secret;
  signer.nostrConnectUri = signer.nostrConnectUri?.replace(/([?&]secret=)[^&]*/, `$1${secret}`);
  if (relays.length > 1) {
    signer.nostrConnectUri = `${signer.nostrConnectUri}${relays
      .slice(1)
      .map((r) => `&relay=${encodeURIComponent(r)}`)
      .join("")}`;
  }
  track(signer);
  return signer;
}

/**
 * nostrconnect:// で、署名アプリが承認するのを待つ。返事は secret でなければ受けない（NIP-46）。
 * 「ack」を受けると、この購読を見たリレーの持ち主などが、自分を署名アプリだと名乗ってつなげてしまう
 */
export async function waitNostrConnect(signer: NDKNip46Signer): Promise<void> {
  const s = inner(signer);
  await listen(signer);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      s.rpc.off("response", on);
      reject(new Nip46Error(t("承認が届きませんでした。署名アプリで承認したあと、この画面に戻ってください。進まないときは bunker:// を使ってください")));
    }, 10 * 60_000);
    const on = (res: NDKRpcResponse) => {
      if (!s.nostrConnectSecret || res.result !== s.nostrConnectSecret) return;
      clearTimeout(timer);
      s.rpc.off("response", on);
      s.bunkerPubkey = res.event.pubkey;
      schemeOf.set(s.rpc, schemeOfContent(res.event.content));
      resolve();
    };
    s.rpc.on("response", on);
  });
  await finishSetup(signer);
}

/**
 * ログアウト：署名アプリに「もう使わない」と知らせて（NIP-46 の logout）、そのアカウントのリモート署名を止め、
 * 署名アプリとのリレーの接続も切る。logout は知らせるだけ（返事を待つのは 2.5 秒まで。返事がなくても止める）。
 * 接続の鍵（client-keypair）はログインの記録ごと forgetAccountData が消す
 */
export function forgetRemoteSigner(pubkey: string) {
  for (const signer of [...live]) {
    if (inner(signer).userPubkey !== pubkey) continue;
    live.delete(signer); // 知らせているあいだに、裏から戻ったときのつなぎ直しをしない
    const stop = () => untrack(signer);
    ask(signer, "logout", [], 2500).then(stop, stop);
  }
}
