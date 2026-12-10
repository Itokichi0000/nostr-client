// 足あと：だれが自分のプロフィールを見たか（mixi の足あと）。NIP にない、Noroshi だけの仕組み。
// 見た人が、DM と同じ封筒（NIP-59 のギフトラップ）で、見られた人にだけ「見ました」を送る。
//   - 中身（rumor）は kind FOOTPRINT_KIND で、本文なし。封（seal）に見た人の署名が入るので、ほかの人になりすませない
//   - 外の封筒は使い捨ての鍵で、["k", FOOTPRINT_KIND] と 30 日で消える expiration を付ける。
//     k は、通知サーバーが「新しい DM」と知らせないため（だれが見たかは外からはわからない）
//   - 残すのは、署名の確認が出ないとき（秘密鍵がアプリの中にあり、取り出してある）だけ。同じ人には 6 時間に 1 回
import { NDKEvent, NDKPrivateKeySigner } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo } from "react";
import { create } from "zustand";

import { flushOnHide } from "@/lib/flushOnHide";
import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";
import { NDKBiometricKeySigner } from "./biometricSigner";
import { sendFootprint } from "./dm/store";
import { isMuted, useMutedPubkeys } from "./mute";
import { ndk } from "./ndk";
import { t } from "@/i18n";
import { CUSTOM_KINDS } from "./customEvents";

/** 足あとの中身の kind（NIP にない。通知サーバーの server/src/format.js と同じ値） */
export const FOOTPRINT_KIND = CUSTOM_KINDS.footprint;
/** 同じ人に、続けて足あとを残さない間 */
const RESEND_SEC = 6 * 3600;
/** 外の封筒が消えるまで */
const EXPIRE_SEC = 30 * 86400;
/** 覚えておく人数・古さ */
const KEEP = 300;
const MAX_AGE_SEC = 90 * 86400;
/** 同じ足あとを 2 度数えないために覚えておく数 */
const KEEP_IDS = 1000;

const HEX = /^[0-9a-f]{64}$/;
const nowSec = () => Math.floor(Date.now() / 1000);
const keyOf = (owner: string) => `noroshi.footprints.${owner}`;
const sentKey = (me: string) => `noroshi.footprints.sent.${me}`;

export type Footprint = { pubkey: string; at: number; count: number };
type Visit = { at: number; count: number };
type Saved = { list: Record<string, Visit>; ids: string[]; seenAt: number };

export const useFootprints = create<Saved & { owner: string | null }>()(() => ({ owner: null, list: {}, ids: [], seenAt: 0 }));

function load(owner: string): Saved {
  try {
    const raw = JSON.parse(kv.getItem(keyOf(owner)) ?? "null") as Partial<Saved> | null;
    const list: Record<string, Visit> = {};
    for (const [pk, v] of Object.entries(raw?.list ?? {})) {
      if (HEX.test(pk) && typeof v?.at === "number" && typeof v.count === "number") list[pk] = { at: v.at, count: v.count };
    }
    return {
      list,
      ids: Array.isArray(raw?.ids) ? raw.ids.filter((x) => typeof x === "string") : [],
      seenAt: typeof raw?.seenAt === "number" ? raw.seenAt : 0,
    };
  } catch {
    return { list: {}, ids: [], seenAt: 0 };
  }
}

function ensure(owner: string) {
  if (useFootprints.getState().owner !== owner) useFootprints.setState({ owner, ...load(owner) });
}

// DM をまとめて開くときは足あとも続けて届くので、書き込みはまとめる。
// ページを閉じる・アプリが裏に回るときは待たずに書く（封筒は「処理済み」として残るので、書く前に消えると足あとだけが消える）
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveNow() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const { owner, list, ids, seenAt } = useFootprints.getState();
  if (owner) kv.setItem(keyOf(owner), JSON.stringify({ list, ids, seenAt }));
}
function scheduleSave() {
  if (saveTimer) return;
  flushOnHide(saveNow);
  saveTimer = setTimeout(saveNow, 500);
}

/** 届いた足あと（dm/store.ts の decryptOne が、開いた rumor を渡す）。id は中身から計算したもの */
export function receiveFootprint(owner: string, rumor: { id: string; pubkey: string; created_at?: number; tags: string[][] }) {
  const from = rumor.pubkey;
  if (!HEX.test(from) || from === owner) return;
  // 自分宛てに書かれたものだけ
  if (!rumor.tags.some((t) => t[0] === "p" && t[1] === owner)) return;
  const now = nowSec();
  // 先の時刻にして、一覧のいちばん上に居座らせない
  const at = Math.min(rumor.created_at ?? 0, now);
  if (at < now - MAX_AGE_SEC) return;
  ensure(owner);
  const s = useFootprints.getState();
  if (s.ids.includes(rumor.id)) return;
  const prev = Object.hasOwn(s.list, from) ? s.list[from] : undefined;
  let list: Record<string, Visit> = { ...s.list, [from]: { at: Math.max(prev?.at ?? 0, at), count: (prev?.count ?? 0) + 1 } };
  const keys = Object.keys(list);
  if (keys.length > KEEP) {
    list = Object.fromEntries(
      Object.entries(list)
        .sort((a, b) => b[1].at - a[1].at)
        .slice(0, KEEP),
    );
  }
  useFootprints.setState({ list, ids: [...s.ids, rumor.id].slice(-KEEP_IDS) });
  scheduleSave();
}

/** 足あとの一覧（新しい順。ミュートした人は出さない） */
export function useFootprintList(owner: string | null): { items: Footprint[]; seenAt: number } {
  const state = useFootprints();
  const muted = useMutedPubkeys();
  useEffect(() => {
    if (owner) ensure(owner);
  }, [owner]);
  return useMemo(() => {
    if (!owner || state.owner !== owner) return { items: [], seenAt: 0 };
    const items = Object.entries(state.list)
      .filter(([pk]) => !muted.has(pk))
      .map(([pubkey, v]) => ({ pubkey, at: v.at, count: v.count }))
      .sort((a, b) => b.at - a.at);
    return { items, seenAt: state.seenAt };
  }, [owner, state, muted]);
}

/** まだ見ていない足あとの数（メニュー・自分のプロフィールに出す） */
export function useNewFootprints(owner: string | null): number {
  const { items, seenAt } = useFootprintList(owner);
  return items.filter((f) => f.at > seenAt).length;
}

/** 足あとの画面を見たので、いまより前のものを「見た」にする */
export function markFootprintsSeen(owner: string) {
  ensure(owner);
  useFootprints.setState({ seenAt: nowSec() });
  scheduleSave();
}

/** ログアウトで、覚えた足あとと、残した記録を消す */
export function forgetFootprints(owner: string) {
  kv.removeItem(keyOf(owner));
  kv.removeItem(sentKey(owner));
  if (useFootprints.getState().owner === owner) useFootprints.setState({ owner: null, list: {}, ids: [], seenAt: 0 });
}

/** 署名の確認（Face ID・Touch ID・パスワード・署名アプリ）を出さずに署名できるか */
export function signsWithoutAsking(): boolean {
  const s = ndk.signer;
  if (s instanceof NDKPrivateKeySigner) return true;
  if (s instanceof NDKBiometricKeySigner) return s.ready;
  return false;
}

function readSent(me: string): Record<string, number> {
  try {
    const raw = JSON.parse(kv.getItem(sentKey(me)) ?? "null") as Record<string, number> | null;
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function writeSent(me: string, sent: Record<string, number>) {
  const now = nowSec();
  const keep = Object.fromEntries(Object.entries(sent).filter(([, at]) => typeof at === "number" && now - at < RESEND_SEC));
  kv.setItem(sentKey(me), JSON.stringify(keep));
}

/** プロフィールを見た（user/[pubkey].tsx が、しばらく開いていたら呼ぶ）。残せるときだけ、相手にだけ送る */
export function leaveFootprint(target: string): void {
  const me = ndk.signer?.pubkey;
  if (!usePrefs.getState().leaveFootprints || !me || target === me || !HEX.test(target)) return;
  if (isMuted(target) || !signsWithoutAsking()) return;
  const sent = readSent(me);
  const now = nowSec();
  if (Object.hasOwn(sent, target) && now - sent[target] < RESEND_SEC) return;
  writeSent(me, { ...sent, [target]: now });
  const rumor = new NDKEvent(ndk, {
    kind: FOOTPRINT_KIND,
    pubkey: me,
    created_at: now,
    content: "",
    tags: [
      ["p", target],
      ["alt", t("Noroshi の足あと（プロフィールを見ました）")],
    ],
  });
  const wrapTags = [
    ["k", String(FOOTPRINT_KIND)],
    ["expiration", String(now + EXPIRE_SEC)],
  ];
  // 届かなかったら、次に開いたときにまた残す
  const undo = () => {
    const cur = readSent(me);
    if (cur[target] === now) {
      delete cur[target];
      writeSent(me, cur);
    }
  };
  void sendFootprint(rumor, target, wrapTags)
    .then((ok) => (ok ? undefined : undo()))
    .catch(undo);
}
