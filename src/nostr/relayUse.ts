// リレーの接続を「いまつないでいる理由」ごとに数える（アプリのリレー・フィード・DM 用リレー）。
// どこかが使わなくなっても、ほかで使っているあいだは切らない。どこも使わなくなったときだけ切る
import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";

const reasons = new Map<string, Set<string>>();
/** holdRelay より前からつながっていた印 */
const PREEXISTING = "preexisting";
/** 偽の署名を送ってきたリレー。このセッションのあいだはつながない */
const quarantined = new Set<string>();

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};

/** NDK が一時的につないだリレーを 30 秒で外すための予約（NDK の中の値。公開されていない） */
function temporaryTimers(): Map<string, ReturnType<typeof setTimeout>> | undefined {
  return (ndk.pool as unknown as { temporaryRelayTimers?: Map<string, ReturnType<typeof setTimeout>> }).temporaryRelayTimers;
}

/**
 * NDK の「30 秒で外す」予約を取り消して、このアプリの持ち物にする。
 * 取り消さないと、DM 用リレーなど使い続けるつもりのリレーが 30 秒で外され、そこでの購読も消えていた。
 * NDK は外したあとも予約の記録を残すので（つなぎ直しても「一時的なもの」扱いのまま）、それも消す
 */
function adoptTemporary(u: string): boolean {
  const timers = temporaryTimers();
  const timer = timers?.get(u);
  if (timer === undefined) return false;
  clearTimeout(timer);
  timers!.delete(u);
  return true;
}

/** reason のためにリレーをつないでおく（まだつないでいなければつなぐ） */
export function holdRelay(url: string, reason: string) {
  const u = norm(url);
  if (quarantined.has(u)) return;
  const wasTemporary = adoptTemporary(u);
  let set = reasons.get(u);
  if (!set) {
    set = new Set<string>();
    // 理由を数える前から NDK がつないでいたリレー（アプリのリレーなど）は、ここで手放しても切らない。
    // NDK が一時的につないでいただけのもの（アウトボックス）は、予約を取り消したのでこちらの持ち物にする
    if (ndk.pool.relays.has(u) && !wasTemporary) set.add(PREEXISTING);
    reasons.set(u, set);
  }
  set.add(reason);
  if (!ndk.pool.relays.has(u)) {
    ndk.addExplicitRelay(u, undefined, true);
    // NDK は足すたびに一覧へ追記するので、同じものを重ねない
    dedupeExplicit(u);
  }
}

function dedupeExplicit(u: string) {
  const list = ndk.explicitRelayUrls;
  if (!list) return;
  let seen = false;
  for (let i = 0; i < list.length; i++) {
    if (norm(list[i]) !== u) continue;
    if (seen) list.splice(i--, 1);
    seen = true;
  }
}

/** reason ではもう使わない。ほかに使っている理由がなければ切る */
export function releaseRelay(url: string, reason: string) {
  const u = norm(url);
  const set = reasons.get(u);
  if (!set) return;
  set.delete(reason);
  if (set.size === 1 && set.has(PREEXISTING)) {
    reasons.delete(u);
    return;
  }
  if (set.size > 0) return;
  reasons.delete(u);
  forget(u);
}

/**
 * プールから外し、NDK の「使うと決めたリレー」の一覧（explicitRelayUrls）からも消す。
 * 一覧に残すと、外したリレーがあとで一時的に使われたときに NDK が外さなくなり、見張り番もつなぎ直し続けて、
 * DM を送った先・検索リレーなどがつながったまま増えていった（使うほど重くなる原因の 1 つ）
 */
function forget(u: string) {
  ndk.pool.removeRelay(u);
  adoptTemporary(u);
  const list = ndk.explicitRelayUrls;
  if (!list) return;
  for (let i = list.length - 1; i >= 0; i--) if (norm(list[i]) === u) list.splice(i, 1);
}

/** どこかの用途でつないでおくと決めたリレーか（切れたらつなぎ直す対象） */
export function isHeld(url: string): boolean {
  const set = reasons.get(norm(url));
  return !!set && [...set].some((r) => r !== PREEXISTING);
}

/** リレーを切ったときに知らせる先（画面のお知らせなど） */
const quarantineListeners = new Set<(url: string) => void>();
export function onRelayQuarantined(fn: (url: string) => void): () => void {
  quarantineListeners.add(fn);
  return () => quarantineListeners.delete(fn);
}

/** 偽の署名を送ってきたリレーを切り、このセッションのあいだはつなぎ直さない */
export function quarantineRelay(url: string) {
  const u = norm(url);
  if (quarantined.has(u)) return;
  quarantined.add(u);
  reasons.delete(u);
  forget(u);
  for (const fn of quarantineListeners) fn(u);
}

export function isQuarantined(url: string): boolean {
  return quarantined.has(norm(url));
}
