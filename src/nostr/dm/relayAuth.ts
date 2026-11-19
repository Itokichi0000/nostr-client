// DM 用リレーなどへの認証（NIP-42）の決まり。ndk.relayAuthDefaultPolicy と reconnect.ts の setAuthQuery を置くのは、
// このファイルを読み込んだときの 1 回だけ。認証してよいリレーの集まりはここだけが持ち、受信・送信は下の add / drop の関数で変える
import { NDKRelayStatus, normalizeRelayUrl, type NDKRelay } from "@nostr-dev-kit/ndk";

import { ndk } from "../ndk";
import { setAuthQuery } from "../reconnect";
import { callSafely } from "../relayUse";

/**
 * DM を受け取るリレー（kind 10050）では、読み書きに NIP-42 の認証が要ることが多い。認証するのは次のリレーだけ：
 * - 自分の DM 用リレー（読むため）
 * - いま DM を送っている先のリレー（相手の DM 用リレーが、送るのにも認証を求めるため）
 */
let authRelays = new Set<string>();
/** 送っている先のリレーと、そこへ送っている数（同時に送っても、終わった方が先に外さないように） */
const sendingTo = new Map<string, number>();
/** 会話を開いていて、送る前から認証しておくリレー（prepareDm） */
const warmAuth = new Map<string, number>();
/** 認証の求めを断ったリレー（DM 用だとわかる前に、フィード・アウトボックスなどでつないだもの） */
const declined = new Set<string>();

/** 認証を断られたリレー（会員だけのリレーなど）と、その時刻。このあいだは認証し直さない */
const authRejected = new Map<string, number>();
const AUTH_RETRY_MS = 10 * 60_000;
/** リレーごとの、認証を求められた時刻。短いあいだに何度も求めるリレーには、しばらく答えない */
const authAsks = new Map<string, number[]>();
const ASK_WINDOW_MS = 30_000;
const ASK_LIMIT = 4;
const watchedRelays = new WeakSet<NDKRelay>();

/**
 * 認証しても無駄なリレーか。会員だけのリレー（nostr.wine など）は認証を断り、REQ のたびに AUTH を送り直す。
 * NDK は AUTH が来るたびに署名して送り、すぐ「認証できた」を知らせて購読を送り直すので、答え続けると
 * REQ → AUTH → 署名 → REQ… が止まらず、画面が数秒ずつ止まり、メモリも増え続けていた。
 * 答えなければ NDK はそのリレーを「認証中」のまま止め、AUTH が来ても何もしなくなる
 */
function authBlocked(url: string): boolean {
  const at = authRejected.get(url);
  if (at !== undefined && Date.now() - at < AUTH_RETRY_MS) return true;
  const recent = (authAsks.get(url) ?? []).filter((t) => Date.now() - t < ASK_WINDOW_MS);
  return recent.length >= ASK_LIMIT;
}

function noteAuthAsk(relay: NDKRelay, url: string) {
  const recent = (authAsks.get(url) ?? []).filter((t) => Date.now() - t < ASK_WINDOW_MS);
  recent.push(Date.now());
  authAsks.set(url, recent);
  if (watchedRelays.has(relay)) return;
  watchedRelays.add(relay);
  relay.on("auth:failed", () => callSafely(() => authRejected.set(normalizeRelayUrl(relay.url), Date.now())));
}

// true を返すと、NDK がそのときの署名者で認証のイベント（kind 22242）に署名して送る（署名者がまだなければ、できるまで待つ）
ndk.relayAuthDefaultPolicy = async (relay) => {
  const url = normalizeRelayUrl(relay.url);
  const blocked = authBlocked(url);
  noteAuthAsk(relay, url);
  if (blocked) return false;
  const ok = authRelays.has(url) || (sendingTo.get(url) ?? 0) > 0 || (warmAuth.get(url) ?? 0) > 0 || (otherAuth.get(url) ?? 0) > 0;
  if (ok) declined.delete(url);
  else declined.add(url);
  return ok;
};

/** DM のほかに認証してよいリレー（NIP-29 のグループのリレーなど。開いているあいだだけ） */
const otherAuth = new Map<string, number>();

// リレーが購読を「auth-required」で断ったとき、認証が済むのを待って送り直すか（reconnect.ts）。
// 上の決まりと同じものを、記録を残さずに読む（認証しないリレーの断りは、待たずに終わったことにする）
setAuthQuery((url) => {
  const u = normalizeRelayUrl(url);
  if (authBlocked(u)) return false;
  return authRelays.has(u) || (sendingTo.get(u) ?? 0) > 0 || (warmAuth.get(u) ?? 0) > 0 || (otherAuth.get(u) ?? 0) > 0;
});

/** url のリレーに認証（NIP-42）してよいことにする。返す関数でやめる。認証を断っていたら、つなぎ直して認証し直す */
export function allowRelayAuth(url: string): () => void {
  const u = normalizeRelayUrl(url);
  otherAuth.set(u, (otherAuth.get(u) ?? 0) + 1);
  void reauthIfDeclined([u]);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = (otherAuth.get(u) ?? 1) - 1;
    if (n > 0) otherAuth.set(u, n);
    else otherAuth.delete(u);
  };
}

/** 古い接続が閉じきるのを待つ上限 */
const CLOSE_WAIT_MS = 3000;

/**
 * 認証を断ったあとのリレーは、NDK が「認証中」のまま止め、二度と認証しない（リレーも AUTH を送り直さない）。
 * そこへ送った DM は「auth-required」で断られ、NDK は認証のあとに送り直すつもりで待ち続けるので、届かないまま時間切れになっていた。
 * 認証すると決めたリレーがその状態なら、つなぎ直して認証からやり直す。
 * 古い接続が閉じきってからつなぐ（すぐつなぐと、古い接続の「閉じた」が新しい接続を切れたことにして、送ったものを捨てていた）
 */
export function reauthIfDeclined(urls: string[]): Promise<void> {
  const waits: Promise<void>[] = [];
  for (const url of urls) {
    const relay = ndk.pool.relays.get(url);
    if (!relay || authBlocked(url)) continue;
    const stuck = relay.status === NDKRelayStatus.AUTH_REQUESTED || relay.status === NDKRelayStatus.AUTHENTICATING;
    if (!declined.has(url) && !stuck) continue;
    declined.delete(url);
    if (relay.status < NDKRelayStatus.CONNECTED) continue;
    waits.push(
      new Promise<void>((resolve) => {
        let done = false;
        const again = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          relay.off("disconnect", again);
          relay.connect().catch(() => {});
          resolve();
        };
        const timer = setTimeout(again, CLOSE_WAIT_MS);
        relay.on("disconnect", again);
        relay.disconnect();
      }),
    );
  }
  return Promise.all(waits).then(() => undefined);
}

/** 自分の DM 用リレー（読むために認証するもの）を入れ替える（受信を始めた・やめたとき） */
export function setInboxAuthRelays(urls: Iterable<string>) {
  authRelays = new Set(urls);
}

/** 自分の DM 用リレーを 1 つ足す（あとから一覧がわかったとき） */
export function addInboxAuthRelay(url: string) {
  authRelays.add(url);
}

/** DM を送っているあいだ、送り先のリレーに認証してよいことにする（数える。dropSendAuth と組で呼ぶ） */
export function addSendAuth(url: string) {
  sendingTo.set(url, (sendingTo.get(url) ?? 0) + 1);
}

export function dropSendAuth(url: string) {
  const n = (sendingTo.get(url) ?? 1) - 1;
  if (n > 0) sendingTo.set(url, n);
  else sendingTo.delete(url);
}

/** 会話を開いているあいだ、相手の DM 用リレーに先に認証しておく（数える。dropWarmAuth と組で呼ぶ） */
export function addWarmAuth(url: string) {
  warmAuth.set(url, (warmAuth.get(url) ?? 0) + 1);
}

export function dropWarmAuth(url: string) {
  const n = (warmAuth.get(url) ?? 1) - 1;
  if (n > 0) warmAuth.set(url, n);
  else warmAuth.delete(url);
}
