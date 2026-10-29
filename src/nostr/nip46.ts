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
import { NDKEvent, NDKNip46Signer, NDKNostrRpc, NDKRelayStatus, type NDKRelay, type NDKRpcResponse, type NDKSigner, type NDKSubscription, type NDKUser } from "@nostr-dev-kit/ndk";
import type NDK from "@nostr-dev-kit/ndk";
import { AppState, Platform } from "react-native";

import { connectNow, reconnectStale } from "./relayHealth";

/** 署名アプリとつなぐ（承認する）のを待つ上限 */
export const CONNECT_WAIT_MS = 120_000;
/** 公開鍵を聞くなど、すぐ返ってくるはずの返事を待つ上限 */
const QUICK_MS = 20_000;
/** 返事がこれだけ来なければ、つなぎ直して送り直す */
const STALE_MS = 12_000;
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

/** NIP-46 のやり取りに使ってよいリレー（wss://。ws:// はこのパソコン・開発リレーだけ） */
export function isNip46Relay(url: string): boolean {
  if (/^wss:\/\/[^\s/?#]+[^\s]*$/i.test(url)) return url.length <= 200;
  return /^ws:\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)(:\d+)?\/?$/i.test(url);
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

type Pending = { event: NDKEvent; at: number; resent: boolean };
const pendingOf = new WeakMap<NDKNostrRpc, Map<string, Pending>>();
/** rpc → その署名者（購読を作り直すため） */
const signerOf = new WeakMap<NDKNostrRpc, NDKNip46Signer>();
const live = new Set<NDKNip46Signer>();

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
  event.content = await rpc.signer.encrypt(remoteUser, event.content, rpc.encryptionType);
  await event.sign(rpc.signer);
  map.set(id, { event, at: Date.now(), resent: false });
  await event.publish(rpc.relaySet as never);
  setTimeout(() => {
    const p = map.get(id);
    if (p && !p.resent) void revive(this, "stale");
  }, STALE_MS);
  return promise;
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
  if (s.subscription) return Promise.resolve();
  const running = listening.get(signer);
  if (running) return running;
  const gen = (generation.get(signer) ?? 0) + 1;
  generation.set(signer, gen);
  const job = (async () => {
    const localUser = await signer.localSigner.user();
    const started = s.rpc.subscribe({ kinds: [24133], "#p": [localUser.pubkey] });
    // EOSE が来たら、作った購読を覚える（作り直したあとに来た古いものは止める）
    void started.then((sub) => {
      if (generation.get(signer) === gen && !s.subscription) s.subscription = sub;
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
 * why：stale（返事が来ない）・resume（アプリに戻った・回線が戻った）
 */
function revive(rpc: NDKNostrRpc, why: "stale" | "resume"): Promise<void> {
  const running = reviving.get(rpc);
  if (running) return running;
  const job = (async () => {
    const signer = signerOf.get(rpc);
    const pool = rpcInner(rpc).pool;
    for (const relay of pool?.relays.values() ?? []) {
      // つながっているはずなのに返事がない接続は捨てる。切れているものはすぐつなぐ
      if (why === "stale" && relay.status >= NDKRelayStatus.CONNECTED) reconnectStale(relay);
      else connectNow(relay);
    }
    if (signer) await relisten(signer).catch(() => {});
    const map = pendingOf.get(rpc);
    if (!map) return;
    const now = Date.now();
    for (const [id, p] of map) {
      // 古すぎる頼みごと（呼んだ側はもう待っていない）は捨てる
      if (now - p.at > CONNECT_WAIT_MS) {
        map.delete(id);
        continue;
      }
      if (p.resent && why === "stale") continue;
      p.resent = true;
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
    // 署名アプリへ切り替えて承認して戻ってきた、などの短いあいだでもつなぎ直す
    if (away > 1500) for (const s of live) void revive(s.rpc, "resume");
  });
  if (Platform.OS === "web" && typeof window !== "undefined")
    window.addEventListener("online", () => {
      for (const s of live) void revive(s.rpc, "resume");
    });
}

/** この署名者を見張る（ログイン・起動時の作り直しのたびに呼ぶ） */
export function track(signer: NDKNip46Signer) {
  signerOf.set(signer.rpc, signer);
  live.add(signer);
  watchResume();
}

/** 使い終わった署名者（ログアウト・承認待ちのまま閉じた） */
export function untrack(signer: NDKNip46Signer) {
  live.delete(signer);
  signer.stop();
  for (const relay of rpcInner(signer.rpc).pool?.relays.values() ?? []) relay.disconnect();
}

// ─── つなぐ ───────────────────────────────────────────────

/** 署名アプリに頼んで、返事を待つ（上限つき） */
function ask(signer: NDKNip46Signer, method: string, params: string[], ms: number): Promise<NDKRpcResponse> {
  const s = inner(signer);
  return new Promise((resolve, reject) => {
    if (!s.bunkerPubkey) return reject(new Nip46Error("署名アプリの公開鍵がわかりません"));
    const timer = setTimeout(() => reject(new Nip46Error("署名アプリから返事がありません。署名アプリを開いて、つながっているか確かめてください")), ms);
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
  return new Nip46Error(text ? `署名アプリが断りました（${text}）` : "署名アプリが接続を断りました");
}

/** つながったあと：使う人の公開鍵を聞き、署名アプリの決めたリレーに移る */
async function finishSetup(signer: NDKNip46Signer): Promise<void> {
  const s = inner(signer);
  const res = await ask(signer, "get_public_key", [], QUICK_MS);
  const pubkey = typeof res.result === "string" ? res.result.trim().toLowerCase() : "";
  if (res.error || !HEX64.test(pubkey)) throw new Nip46Error("署名アプリから公開鍵を受け取れませんでした");
  s.userPubkey = pubkey;
  s._user = s.ndk.getUser({ pubkey });
  // 署名アプリがリレーを替えたいと言えば替える（言わない署名アプリは 5 秒で先へ。NDK の switchRelays）
  await Promise.race([s.switchRelays().catch(() => {}), new Promise((r) => setTimeout(r, 12_000))]);
}

/** bunker:// でつなぐ。perms は求める権限 */
export async function connectBunker(ndk: NDK, info: BunkerInfo, perms: string, onAuthUrl: (url: string) => void): Promise<NDKNip46Signer> {
  const signer = new NDKNip46Signer(ndk, false, undefined, info.relays);
  const s = inner(signer);
  s.bunkerPubkey = info.pubkey;
  s.secret = info.secret ?? null;
  s.relayUrls = info.relays;
  track(signer);
  s.rpc.on("authUrl", (url: unknown) => {
    if (typeof url === "string") onAuthUrl(url);
  });
  try {
    await listen(signer);
    // NIP-46：connect の引数は [署名アプリの公開鍵, secret, 求める権限]
    const res = await ask(signer, "connect", [info.pubkey, info.secret ?? "", perms], CONNECT_WAIT_MS);
    if (res.error || (res.result !== "ack" && res.result !== info.secret)) throw refusal(res.error);
    await finishSetup(signer);
    return signer;
  } catch (e) {
    untrack(signer);
    throw e;
  }
}

/** nostrconnect:// の接続を作る（まだつながっていない）。リレーはいくつでも URI に書く */
export function createNostrConnect(ndk: NDK, relays: string[], options: { name: string; perms: string; url?: string; image?: string }): NDKNip46Signer {
  // 接続の文字列（nostrconnect://）を作るのは NDK。書かれるリレーは 1 つ目だけなので、残りを足す
  const signer = new NDKNip46Signer(ndk, undefined, undefined, relays, options);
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
      reject(new Nip46Error("承認が届きませんでした。署名アプリで承認したあと、この画面に戻ってください。進まないときは bunker:// を使ってください"));
    }, 10 * 60_000);
    const on = (res: NDKRpcResponse) => {
      if (!s.nostrConnectSecret || res.result !== s.nostrConnectSecret) return;
      clearTimeout(timer);
      s.rpc.off("response", on);
      s.bunkerPubkey = res.event.pubkey;
      resolve();
    };
    s.rpc.on("response", on);
  });
  await finishSetup(signer);
}

/** ログアウト：そのアカウントのリモート署名を止め、署名アプリとのリレーの接続も切る */
export function forgetRemoteSigner(pubkey: string) {
  for (const signer of [...live]) if (inner(signer).userPubkey === pubkey) untrack(signer);
}
