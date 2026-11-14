// 使わないリレーの一覧（NIP-51 kind 10006。relay タグ）。ここに入れたリレーには、これから新しくつながない。
// ほかのクライアントでも同じ一覧が使えるよう、公開の一覧として出す（暗号化した中身・知らないタグは消さずに残す）。
// つなぐかどうかの判断は、NDK の relayConnectionFilter を外から包んで足す（ndk.ts は触らない）。
// 端末にも写しを置き、開いた直後（リレーから一覧が届く前）から効くようにする
import { NDKEvent, normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "./account";
import { fetchLatestOwn } from "./actions";
import { ndk } from "./ndk";
import { signAndPublishReplaceable } from "./signers";
import { t } from "@/i18n";

export const BLOCKED_RELAYS_KIND = 10006;
/** 一覧に入れられる数（多すぎる一覧を読んで重くならないように） */
export const MAX_BLOCKED = 100;

const keyOf = (owner: string) => `noroshi.blockedRelays.v1.${owner}`;

export const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url.trim());
  } catch {
    return url.trim();
  }
};

type Saved = { at: number; urls: string[] };

type State = {
  owner: string | null;
  urls: string[];
  /** リレーから読んだ・出した一覧の時刻（端末の写しより新しいものだけで置き換える） */
  at: number;
};

export const useBlockedRelays = create<State>()(() => ({ owner: null, urls: [], at: 0 }));

let blocked = new Set<string>();

function readSaved(owner: string): Saved {
  try {
    const v = JSON.parse(kv.getItem(keyOf(owner)) ?? "null") as Partial<Saved> | null;
    if (v && Array.isArray(v.urls)) {
      return { at: typeof v.at === "number" ? v.at : 0, urls: v.urls.filter((u): u is string => typeof u === "string").slice(0, MAX_BLOCKED) };
    }
  } catch {}
  return { at: 0, urls: [] };
}

function apply(owner: string | null, saved: Saved, persist: boolean) {
  const urls = [...new Set(saved.urls.map(norm))].slice(0, MAX_BLOCKED);
  blocked = new Set(urls);
  useBlockedRelays.setState({ owner, urls, at: saved.at });
  if (persist && owner) {
    try {
      kv.setItem(keyOf(owner), JSON.stringify({ at: saved.at, urls }));
    } catch {}
  }
}

/** 使わないリレーか */
export function isBlockedRelay(url: string): boolean {
  return blocked.size > 0 && blocked.has(norm(url));
}

/** 一覧のタグから、使わないリレーを読む（wss:// / ws:// の形のものだけ） */
export function blockedFromEvent(event: Pick<NDKEvent, "tags">): string[] {
  return [
    ...new Set(
      event.tags
        .filter((t) => t[0] === "relay" && typeof t[1] === "string" && /^wss?:\/\/[^\s]{1,500}$/i.test(t[1]))
        .map((t) => norm(t[1])),
    ),
  ].slice(0, MAX_BLOCKED);
}

/** リレーから自分の一覧を読み直す（端末の写しより新しければ置き換える） */
export async function syncBlockedRelays(owner: string): Promise<void> {
  const { event } = await fetchLatestOwn(BLOCKED_RELAYS_KIND, owner);
  if (!event || useAccount.getState().pubkey !== owner) return;
  const at = event.created_at ?? 0;
  if (at <= useBlockedRelays.getState().at) return;
  apply(owner, { at, urls: blockedFromEvent(event) }, true);
}

/** 書き換えの順番待ち（続けて押したとき、前の変更を土台にする） */
let queue: Promise<unknown> = Promise.resolve();

/**
 * 一覧を書き換えて公開する（足す・外す）。書く直前にリレーから取り直し、知らないタグ・暗号化した中身は残す。
 * 足したリレーがこのアプリのリレーに入っていれば、そこからも外す（入れたままだと、開くたびにつないでしまう）
 */
export function setRelayBlocked(url: string, on: boolean): Promise<void> {
  const run = queue.catch(() => {}).then(async () => {
    const me = useAccount.getState().pubkey;
    if (!me || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
    const target = norm(url);
    const { event: latest } = await fetchLatestOwn(BLOCKED_RELAYS_KIND, me);
    const base = latest && (latest.created_at ?? 0) >= useBlockedRelays.getState().at ? latest : null;
    const current = base ? blockedFromEvent(base) : useBlockedRelays.getState().urls;
    if (on && !current.includes(target) && current.length >= MAX_BLOCKED) throw new Error(t("使わないリレーは {n} 個までです", { n: MAX_BLOCKED }));
    const next = on ? [...new Set([...current, target])] : current.filter((u) => u !== target);
    const keep = (base?.tags ?? []).filter((t) => t[0] !== "relay");
    // 書き手を決めておく（取り直しのあいだにアカウントを切り替えたら、署名しない）
    const event = new NDKEvent(ndk, {
      kind: BLOCKED_RELAYS_KIND,
      content: base?.content ?? "",
      tags: [...keep, ...next.map((u) => ["relay", u])],
      pubkey: me,
    });
    // 先に手元で効かせる（公開を待たずに、つながないように）
    apply(me, { at: useBlockedRelays.getState().at, urls: next }, false);
    try {
      await signAndPublishReplaceable(event, Math.max((base?.created_at ?? 0) + 1, useBlockedRelays.getState().at + 1));
    } catch (e) {
      // 出せなかったら元に戻す
      apply(me, { at: useBlockedRelays.getState().at, urls: current }, false);
      throw e;
    }
    apply(me, { at: event.created_at ?? Math.floor(Date.now() / 1000), urls: next }, true);
    if (on) {
      const prefs = usePrefs.getState();
      for (const r of prefs.relays) if (norm(r) === target) prefs.removeRelay(r);
    }
  });
  queue = run;
  return run;
}

/** ログアウト・アカウントを消すとき：端末の写しを消す */
export function forgetBlockedRelays(owner: string) {
  try {
    kv.removeItem(keyOf(owner));
  } catch {}
  if (useBlockedRelays.getState().owner === owner) apply(owner, { at: 0, urls: [] }, false);
}

// ─── 起動したとき：いまのアカウントの写しを読み、NDK のつなぐかどうかの判断に足す ───

let syncTimer: ReturnType<typeof setTimeout> | null = null;
function follow(owner: string | null) {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = null;
  apply(owner, owner ? readSaved(owner) : { at: 0, urls: [] }, false);
  // ほかの端末・クライアントで変えた一覧も、少ししてから読み直す（開いた直後の読み込みと重ねない）
  if (owner) syncTimer = setTimeout(() => void syncBlockedRelays(owner).catch(() => {}), 8000);
}

follow(useAccount.getState().pubkey);
useAccount.subscribe((s, prev) => {
  if (s.pubkey !== prev.pubkey) follow(s.pubkey);
});

const original = ndk.relayConnectionFilter;
ndk.relayConnectionFilter = (url: string) => !isBlockedRelay(url) && (original ? original(url) : true);
