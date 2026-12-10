// DM（NIP-17）の「既読」と「入力中…」（1 対 1 の会話だけ）。計算は receiptMath.ts、しくみは docs/custom-events.md。
// - 送るのは、設定がオンで、署名の確認が出ないとき（秘密鍵がアプリの中にあり、取り出してある。足あとと同じ signsWithoutAsking）だけ。
//   リモート署名・ブラウザ拡張では、読むたびに確認が出るので送らない（受け取ったものは見せる）
// - 送る相手は、いちばん新しいメッセージに「対応している印」（noroshi-receipts）があった人だけ
// - 受け取った既読・入力中は、DM の置き場に入れない（dm/store.ts の decryptOne が、開いた rumor をここに渡して null を返す）。
//   なので吹き出し・未読の数・新着の音・一覧の最後の行には数えない。差出人は封（seal）の署名で確かめた rumor.pubkey だけを信じる
// - 端末に覚えるもの（相手ごとの既読の位置・対応しているか・送った既読）はアカウントごと。forgetAccount.ts から forgetReceipts で消す
import { NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect } from "react";
import { AppState } from "react-native";
import { create } from "zustand";

import { flushOnHide } from "@/lib/flushOnHide";
import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";
import { t } from "@/i18n";
import { signsWithoutAsking } from "../footprints";
import { isMuted } from "../mute";
import { ndk } from "../ndk";
import { sendFootprint } from "./store";
import type { DmMessage } from "./types";
import { isGroupKey } from "./wrap";
import {
  capsTag,
  latestFrom,
  nextReadMark,
  nextSupport,
  readCaps,
  readCovers,
  readRumorTags,
  readSendDelay,
  readTarget,
  shouldSendTyping,
  signalWrapTags,
  typingIsFresh,
  typingRumorTags,
  TYPING_KIND,
  TYPING_SHOW_MS,
  READ_KIND,
  type ReadMark,
  type SupportEntry,
} from "./receiptMath";

const HEX = /^[0-9a-f]{64}$/;
/** 覚えておく相手の数 */
const KEEP = 300;
const keyOf = (owner: string) => `noroshi.dm.receipts.${owner}`;
const nowSec = () => Math.floor(Date.now() / 1000);

type Saved = {
  /** 相手が読んだ、自分のメッセージの位置 */
  readBy: Record<string, ReadMark>;
  /** 相手が既読・入力中に対応しているか（相手のいちばん新しいメッセージの印） */
  support: Record<string, SupportEntry>;
  /** 自分が最後に送った既読（相手のメッセージの id） */
  sent: Record<string, string>;
};

type State = Saved & {
  owner: string | null;
  /** 相手が打っている（いつまで出すか・その知らせの rumor の時刻）。端末に残さない */
  typing: Record<string, { until: number; at: number }>;
};

export const useReceipts = create<State>()(() => ({ owner: null, readBy: {}, support: {}, sent: {}, typing: {} }));

function cleanMap<V>(raw: unknown, ok: (v: unknown) => v is V): Record<string, V> {
  const out: Record<string, V> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) if (HEX.test(k) && ok(v)) out[k] = v;
  return out;
}
const isMark = (v: unknown): v is ReadMark => !!v && typeof v === "object" && typeof (v as ReadMark).id === "string" && HEX.test((v as ReadMark).id) && typeof (v as ReadMark).at === "number";
const isSupport = (v: unknown): v is SupportEntry =>
  !!v && typeof v === "object" && typeof (v as SupportEntry).at === "number" && typeof (v as SupportEntry).read === "boolean" && typeof (v as SupportEntry).typing === "boolean";
const isId = (v: unknown): v is string => typeof v === "string" && HEX.test(v);

function load(owner: string): Saved {
  try {
    const raw = JSON.parse(kv.getItem(keyOf(owner)) ?? "null") as Partial<Saved> | null;
    return { readBy: cleanMap(raw?.readBy, isMark), support: cleanMap(raw?.support, isSupport), sent: cleanMap(raw?.sent, isId) };
  } catch {
    return { readBy: {}, support: {}, sent: {} };
  }
}

function ensure(owner: string) {
  if (useReceipts.getState().owner !== owner) useReceipts.setState({ owner, typing: {}, ...load(owner) });
}

/** アカウントの DM を読みはじめたとき（dm/store.ts の startDmSync）に、覚えたものを読む */
export function loadReceipts(owner: string) {
  if (HEX.test(owner)) ensure(owner);
}

/** 数が増えたら、古いものから忘れる（support は時刻で、ほかは入れた順） */
function trim<V>(map: Record<string, V>, at?: (v: V) => number): Record<string, V> {
  const keys = Object.keys(map);
  if (keys.length <= KEEP) return map;
  const entries = Object.entries(map);
  if (at) entries.sort((a, b) => at(b[1]) - at(a[1]));
  else entries.reverse();
  return Object.fromEntries(entries.slice(0, KEEP));
}

// DM をまとめて開くときは続けて届くので、書き込みはまとめる
// ページを閉じる・裏に回るときは待たずに書く（封筒は「処理済み」として残るので、書く前に消えると既読の位置だけが消える）
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveNow() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const { owner, readBy, support, sent } = useReceipts.getState();
  if (owner) kv.setItem(keyOf(owner), JSON.stringify({ readBy: trim(readBy, (v) => v.at), support: trim(support, (v) => v.at), sent: trim(sent) }));
}
function scheduleSave() {
  if (saveTimer) return;
  flushOnHide(saveNow);
  saveTimer = setTimeout(saveNow, 500);
}

/** 自分の DM の rumor に付ける、対応している印（設定がどちらもオフなら付けない） */
export function myCapsTag(): string[] | null {
  const p = usePrefs.getState();
  return capsTag({ read: p.readReceipts, typing: p.typingIndicator });
}

/** 届いた 1 対 1 の DM（相手が書いたもの）の印を覚える。dm/store.ts の decryptOne が呼ぶ */
export function noteReceiptSupport(owner: string, peer: string, at: number, tags: string[][]) {
  if (!HEX.test(peer) || peer === owner) return;
  ensure(owner);
  const s = useReceipts.getState();
  const prev = Object.hasOwn(s.support, peer) ? s.support[peer] : undefined;
  const next = nextSupport(prev, at, readCaps(tags));
  const typing = Object.hasOwn(s.typing, peer) ? s.typing[peer] : undefined;
  // 相手のメッセージが届いたら、その前の「入力中」は消す
  const clearTyping = !!typing && at >= typing.at - 2;
  if (next === prev && !clearTyping) return;
  const patch: Partial<State> = {};
  if (next !== prev && next) patch.support = { ...s.support, [peer]: next };
  if (clearTyping) {
    const rest = { ...s.typing };
    delete rest[peer];
    patch.typing = rest;
  }
  useReceipts.setState(patch);
  if (patch.support) scheduleSave();
}

type Rumor = { pubkey: string; created_at?: number; tags: string[][] };

/** 届いた既読（kind 2781）。差出人（rumor.pubkey）は封の署名で確かめてある */
export function receiveRead(owner: string, rumor: Rumor, knownAt: (id: string) => number | undefined) {
  const from = rumor.pubkey;
  if (!HEX.test(from) || from === owner || isMuted(from) || !usePrefs.getState().readReceipts) return;
  const id = readTarget(rumor.tags, owner);
  if (!id) return;
  ensure(owner);
  // 位置は、この端末で知っている自分のメッセージの時刻（知らなければ既読の時刻。先の時刻にはしない）
  const at = knownAt(id) ?? Math.min(rumor.created_at ?? 0, nowSec());
  const s = useReceipts.getState();
  const prev = Object.hasOwn(s.readBy, from) ? s.readBy[from] : undefined;
  const next = nextReadMark(prev, { id, at });
  if (!next || next === prev) return;
  useReceipts.setState({ readBy: { ...s.readBy, [from]: next } });
  scheduleSave();
}

const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** 届いた入力中（kind 2782）。新しいもの（20 秒以内）だけを、7 秒出す */
export function receiveTyping(owner: string, rumor: Rumor) {
  const from = rumor.pubkey;
  if (!HEX.test(from) || from === owner || isMuted(from) || !usePrefs.getState().typingIndicator) return;
  if (!typingIsFresh(rumor.tags, owner, rumor.created_at, nowSec())) return;
  ensure(owner);
  const s = useReceipts.getState();
  const at = rumor.created_at ?? 0;
  const prev = Object.hasOwn(s.typing, from) ? s.typing[from] : undefined;
  if (prev && prev.at > at) return;
  const until = Date.now() + TYPING_SHOW_MS;
  useReceipts.setState({ typing: { ...s.typing, [from]: { until, at } } });
  const old = typingTimers.get(from);
  if (old) clearTimeout(old);
  typingTimers.set(
    from,
    setTimeout(() => {
      typingTimers.delete(from);
      const cur = useReceipts.getState().typing;
      if (!Object.hasOwn(cur, from) || cur[from].until > Date.now() + 50) return;
      const rest = { ...cur };
      delete rest[from];
      useReceipts.setState({ typing: rest });
    }, TYPING_SHOW_MS + 20),
  );
}

// ─── 送る ───

/** この相手に、既読・入力中を送ってよいか（設定・署名の確認が出ない・1 対 1・相手が対応している・ミュートしていない） */
function canSendTo(peer: string, which: "read" | "typing"): string | null {
  const me = ndk.signer?.pubkey;
  if (!me || !HEX.test(me) || !HEX.test(peer) || peer === me || isGroupKey(peer)) return null;
  ensure(me);
  const p = usePrefs.getState();
  if (which === "read" ? !p.readReceipts : !p.typingIndicator) return null;
  if (isMuted(peer) || !signsWithoutAsking()) return null;
  const sup = useReceipts.getState().support;
  if (!Object.hasOwn(sup, peer) || !sup[peer][which]) return null;
  return me;
}

function signal(me: string, peer: string, kind: number, tags: string[][], alt: string): Promise<boolean> {
  const now = nowSec();
  const rumor = new NDKEvent(ndk, { kind, pubkey: me, created_at: now, content: "", tags: [...tags, ["alt", alt]] });
  // 足あとと同じ送り方（相手の DM 用リレーへ、相手にだけ封をして。自分宛ての控えは送らない）
  return sendFootprint(rumor, peer, signalWrapTags(kind, now)).catch(() => false);
}

const readTimers = new Map<string, ReturnType<typeof setTimeout>>();
const readPending = new Map<string, string>();
const readLastAt = new Map<string, number>();

/** 既読を送る（会話が見えているあいだに、相手の新しいメッセージが見えたとき。いちばん新しい id だけを 3 秒に 1 回まで） */
function sendReadNow(peer: string) {
  const id = readPending.get(peer);
  readPending.delete(peer);
  if (!id) return;
  const me = canSendTo(peer, "read");
  if (!me || AppState.currentState !== "active") return;
  const sent = useReceipts.getState().sent;
  if (Object.hasOwn(sent, peer) && sent[peer] === id) return;
  readLastAt.set(peer, Date.now());
  void signal(me, peer, READ_KIND, readRumorTags(peer, id), t("Noroshi の既読")).then((ok) => {
    if (!ok || useReceipts.getState().owner !== me) return;
    const s = useReceipts.getState();
    useReceipts.setState({ sent: { ...s.sent, [peer]: id } });
    scheduleSave();
  });
}

export function noteSeen(peer: string, id: string) {
  if (!canSendTo(peer, "read")) return;
  const sent = useReceipts.getState().sent;
  const delay = readSendDelay(id, Object.hasOwn(sent, peer) ? sent[peer] : undefined, readLastAt.get(peer) ?? 0, Date.now());
  if (delay === null) return;
  readPending.set(peer, id);
  if (readTimers.has(peer)) return;
  if (delay === 0) {
    sendReadNow(peer);
    return;
  }
  readTimers.set(
    peer,
    setTimeout(() => {
      readTimers.delete(peer);
      sendReadNow(peer);
    }, delay),
  );
}

const typingLastAt = new Map<string, number>();

/** 入力欄の文が変わったとき（打っているあいだ、5 秒に 1 回まで知らせる） */
export function noteTyping(peer: string, text: string) {
  const now = Date.now();
  if (!shouldSendTyping(text, typingLastAt.get(peer) ?? 0, now)) return;
  const me = canSendTo(peer, "typing");
  if (!me || AppState.currentState !== "active") return;
  typingLastAt.set(peer, now);
  void signal(me, peer, TYPING_KIND, typingRumorTags(peer), t("Noroshi の入力中"));
}

/** 送ったので、次に打ちはじめたらすぐ知らせる */
export function stopTyping(peer: string) {
  typingLastAt.delete(peer);
}

/**
 * 会話の画面が見えているあいだ（visible）、相手のいちばん新しいメッセージを既読として送る。
 * messages は会話の吹き出し（古い順、裏の知らせを除いたもの）。allowed は、知らない人からのリクエストでないとき
 */
export function useSendReadReceipts(peer: string, messages: readonly DmMessage[], visible: boolean, allowed: boolean) {
  const latest = !isGroupKey(peer) && HEX.test(peer) ? latestFrom(messages, peer) : null;
  const id = latest && latest.proto === "nip17" ? latest.id : null;
  useEffect(() => {
    if (!visible || !allowed || !id) return undefined;
    if (AppState.currentState === "active") noteSeen(peer, id);
    // 裏から戻ったときにも（見えたので）
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") noteSeen(peer, id);
    });
    return () => sub.remove();
  }, [peer, id, visible, allowed]);
}

// ─── 見る ───

/** 自分のこのメッセージが、相手に読まれたか（設定がオフなら、いつも false） */
export function useReadByPeer(m: Pick<DmMessage, "id" | "peer" | "createdAt">): boolean {
  const on = usePrefs((s) => s.readReceipts);
  return useReceipts((s) => on && !isGroupKey(m.peer) && Object.hasOwn(s.readBy, m.peer) && readCovers(s.readBy[m.peer], m));
}

/** 相手がいま打っているか */
export function useTypingNow(peer: string): boolean {
  const on = usePrefs((s) => s.typingIndicator);
  return useReceipts((s) => on && Object.hasOwn(s.typing, peer));
}

/** ログアウト・アカウントを消すときに、覚えたものを消す */
export function forgetReceipts(owner: string) {
  kv.removeItem(keyOf(owner));
  if (useReceipts.getState().owner === owner) useReceipts.setState({ owner: null, readBy: {}, support: {}, sent: {}, typing: {} });
  for (const timer of [...readTimers.values(), ...typingTimers.values()]) clearTimeout(timer);
  readTimers.clear();
  typingTimers.clear();
  readPending.clear();
  readLastAt.clear();
  typingLastAt.clear();
}
