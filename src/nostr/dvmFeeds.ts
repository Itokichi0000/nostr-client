// おすすめのフィード（NIP-90 の DVM：データを選んでくれる自動の相手）。
//   - DVM の一覧：kind 31990（NIP-89）で k=5300 を出しているもの。content に名前・説明・絵（JSON）
//   - 頼む：kind 5300（p に DVM、relays に返事を置いてほしいリレー、param user に自分）を自分の鍵で署名して送る
//   - 返事：kind 6300（content は ["e", 投稿の id, リレー] の並びの JSON）。途中の知らせは kind 7000（status・amount）
// お金の要る DVM（31990 の amount・subscription、または 7000 の payment-required・amount）は使わない（払わない）。
// 返事の中の投稿は、署名を確かめてから並べる
import { NDKEvent, NDKRelaySet, NDKSubscriptionCacheUsage, type NDKFilter, type NDKKind, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

import { DEV_RELAY_URL } from "@/config/relays";
import { cleanName } from "@/lib/format";
import { kv } from "@/lib/kv";
import { isMediaUrl } from "@/lib/mediaUrl";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "./account";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { holdRelay, releaseRelay } from "./relayUse";
import { verified } from "./sigQueue";
import { signEvent } from "./signers";
import { t } from "@/i18n";

export const DVM_INFO = 31990 as NDKKind;
export const DVM_REQUEST = 5300 as NDKKind;
export const DVM_RESULT = 6300 as NDKKind;
export const DVM_STATUS = 7000 as NDKKind;

/** DVM がよく待っているリレー（返事もここに置いてもらう） */
export const DVM_RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net"];
/** 返事を待つ時間 */
const WAIT_MS = 45_000;
/** 前の返事をそのまま使う時間（開くたびに頼んで、署名の確認を何度も出さないように） */
const FRESH_MS = 10 * 60_000;
/** 並べる投稿の数 */
const MAX_RESULTS = 100;
const HEX64 = /^[0-9a-f]{64}$/;

export type DvmInfo = {
  pubkey: string;
  name: string;
  about: string;
  picture?: string;
  /** お金が要る（使わない） */
  paid: boolean;
  /** 頼んだ人に合わせて選ぶ */
  personalized: boolean;
  at: number;
};

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** 31990 の amount：数が 0 より大きい・"free" でない文字なら、お金が要る */
function isPaidAmount(v: unknown): boolean {
  if (v === undefined || v === null || v === false) return false;
  if (typeof v === "number") return v > 0;
  const s = String(v).trim().toLowerCase();
  if (!s || s === "0" || s === "free" || s === "none") return false;
  const n = Number(s);
  return Number.isNaN(n) ? true : n > 0;
}

export function parseDvmInfo(e: NDKEvent): DvmInfo | null {
  if (e.kind !== DVM_INFO || !e.tags.some((t) => t[0] === "k" && t[1] === String(DVM_REQUEST))) return null;
  let meta: Record<string, unknown> = {};
  try {
    const c = e.content.trim();
    if (c.startsWith("{") && c.length <= 20_000) {
      const v: unknown = JSON.parse(c);
      if (v && typeof v === "object" && !Array.isArray(v)) meta = v as Record<string, unknown>;
    }
  } catch {
    // 形の崩れた説明は読まない
  }
  const name = cleanName(str(meta.display_name) || str(meta.name) || e.tagValue("name") || "").slice(0, 60);
  const about = (str(meta.about) || e.tagValue("about") || "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, 300);
  const pic = str(meta.picture) || str(meta.image);
  const amountTag = e.tags.find((t) => t[0] === "amount")?.[1];
  return {
    pubkey: e.pubkey,
    name: name || t("名前のないフィード"),
    about,
    picture: isMediaUrl(pic) ? pic : undefined,
    paid: isPaidAmount(meta.amount) || isPaidAmount(amountTag) || meta.subscription === true,
    personalized: meta.personalized === true,
    at: e.created_at ?? 0,
  };
}

const useRelayList = () => {
  const dev = usePrefs((s) => s.relayMode === "dev");
  return dev ? [DEV_RELAY_URL] : DVM_RELAYS;
};
const relayList = () => (usePrefs.getState().relayMode === "dev" ? [DEV_RELAY_URL] : DVM_RELAYS);

// ─── DVM の一覧 ───────────────────────────────────────

export const useDvmInfos = create<{ byPubkey: Record<string, DvmInfo> }>()(() => ({ byPubkey: {} }));

async function rememberInfo(e: NDKEvent): Promise<DvmInfo | null> {
  if (!(await verified(e))) return null;
  const info = parseDvmInfo(e);
  if (!info) return null;
  const prev = useDvmInfos.getState().byPubkey[info.pubkey];
  if (prev && prev.at >= info.at) return prev;
  // 頼んだときにお金を求められたものは、新しい説明が届いても「お金が要ります」のまま
  const next = prev?.paid ? { ...info, paid: true } : info;
  useDvmInfos.setState((s) => ({ byPubkey: { ...s.byPubkey, [info.pubkey]: next } }));
  return next;
}

/** 頼んだらお金を求めてきた DVM（31990 には書いていなかったもの） */
function markPaid(pubkey: string) {
  const prev = useDvmInfos.getState().byPubkey[pubkey];
  if (prev && !prev.paid) useDvmInfos.setState((s) => ({ byPubkey: { ...s.byPubkey, [pubkey]: { ...prev, paid: true } } }));
}

/** おすすめのフィードを出している DVM の一覧（お金の要らないものが先） */
export function useDvmDirectory(): { list: DvmInfo[]; loading: boolean } {
  const relays = useRelayList();
  const byPubkey = useDvmInfos((s) => s.byPubkey);
  const [loading, setLoading] = useState(true);
  const relayKey = relays.join(",");
  useEffect(() => {
    const filter: NDKFilter = { kinds: [DVM_INFO], "#k": [String(DVM_REQUEST)], limit: 200 };
    const sub = ndk.subscribe(filter, {
      closeOnEose: true,
      cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
      relaySet: NDKRelaySet.fromRelayUrls(relayKey.split(","), ndk),
      onEvent: (e) => void rememberInfo(e),
      onEose: () => setTimeout(() => setLoading(false), 300),
    });
    const t = setTimeout(() => setLoading(false), 9000);
    return () => {
      clearTimeout(t);
      sub.stop();
    };
  }, [relayKey]);
  const list = useMemo(() => Object.values(byPubkey).sort((a, b) => Number(a.paid) - Number(b.paid) || b.at - a.at), [byPubkey]);
  return { list, loading };
}

/** 1 つの DVM の説明（なければ取りに行く） */
export function useDvmInfo(pubkey: string | null): DvmInfo | undefined {
  const info = useDvmInfos((s) => (pubkey ? s.byPubkey[pubkey] : undefined));
  const relays = useRelayList();
  const relayKey = relays.join(",");
  useEffect(() => {
    if (!pubkey || info) return;
    const sub = ndk.subscribe(
      { kinds: [DVM_INFO], authors: [pubkey], "#k": [String(DVM_REQUEST)] },
      { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, relaySet: NDKRelaySet.fromRelayUrls(relayKey.split(","), ndk), onEvent: (e) => void rememberInfo(e) },
    );
    return () => sub.stop();
  }, [pubkey, info, relayKey]);
  return info;
}

// ─── ホームに足した DVM（この端末に覚える） ──────────────────

const CHOICES_KEY = "noroshi.dvmFeeds.v1";
export type DvmChoice = { pubkey: string; name: string; picture?: string };

function loadChoices(): DvmChoice[] {
  try {
    const v: unknown = JSON.parse(kv.getItem(CHOICES_KEY) ?? "[]");
    if (!Array.isArray(v)) return [];
    return v
      .filter((x): x is DvmChoice => !!x && typeof x === "object" && HEX64.test(str((x as DvmChoice).pubkey)) && typeof (x as DvmChoice).name === "string")
      .map((x) => ({ pubkey: x.pubkey, name: cleanName(x.name).slice(0, 60) || t("おすすめ"), picture: isMediaUrl(x.picture) ? x.picture : undefined }))
      .slice(0, 20);
  } catch {
    return [];
  }
}

export const useDvmChoices = create<{ list: DvmChoice[] }>()(() => ({ list: loadChoices() }));

function saveChoices(list: DvmChoice[]) {
  useDvmChoices.setState({ list });
  try {
    kv.setItem(CHOICES_KEY, JSON.stringify(list));
  } catch {}
}

export const dvmFeedId = (pubkey: string) => `dvm:${pubkey}` as const;

/** ホームのフィードに足す（お金の要るものは足さない） */
export function addDvmFeed(info: DvmInfo) {
  if (info.paid) throw new Error(t("この DVM はお金が要ります。Noroshi では使えません"));
  const rest = useDvmChoices.getState().list.filter((c) => c.pubkey !== info.pubkey);
  saveChoices([...rest, { pubkey: info.pubkey, name: info.name, picture: info.picture }].slice(-20));
  const prefs = usePrefs.getState();
  const id = dvmFeedId(info.pubkey);
  if (!prefs.homeFeeds.includes(id)) prefs.setHomeFeeds([...prefs.homeFeeds, id]);
}

export function removeDvmFeed(pubkey: string) {
  saveChoices(useDvmChoices.getState().list.filter((c) => c.pubkey !== pubkey));
  const prefs = usePrefs.getState();
  const id = dvmFeedId(pubkey);
  if (prefs.homeFeeds.includes(id)) prefs.setHomeFeeds(prefs.homeFeeds.filter((x) => x !== id));
}

/** ホームの上のタブに出すもの */
export function useDvmChips(): { id: `dvm:${string}`; label: string }[] {
  const list = useDvmChoices((s) => s.list);
  return useMemo(() => list.map((c) => ({ id: dvmFeedId(c.pubkey), label: c.name })), [list]);
}

// ─── 頼む・返事を受け取る ──────────────────────────────

export type DvmStatus = "asking" | "waiting" | "processing" | "done" | "paid" | "error" | "timeout" | "readonly";
export type DvmRun = { status: DvmStatus; message?: string; ids: string[]; hints: Record<string, string>; at: number };

/** 返事は頼んだ人ごと（自分に合わせて選ぶ DVM があるので）に覚える。key は「自分|DVM」 */
export const runKey = (me: string | null, pubkey: string) => `${me ?? "anon"}|${pubkey}`;
const resultStoreKey = (key: string) => `noroshi.dvmResult.${key.replace("|", ".")}`;

function loadResult(key: string): DvmRun | undefined {
  try {
    const v = JSON.parse(kv.getItem(resultStoreKey(key)) ?? "null") as { ids?: unknown; at?: unknown } | null;
    if (!v || !Array.isArray(v.ids) || typeof v.at !== "number") return undefined;
    return { status: "done", ids: v.ids.filter((x): x is string => typeof x === "string" && HEX64.test(x)).slice(0, MAX_RESULTS), hints: {}, at: v.at };
  } catch {
    return undefined;
  }
}

export const useDvmRuns = create<{ runs: Record<string, DvmRun> }>()(() => ({ runs: {} }));

function setRun(key: string, patch: Partial<DvmRun>) {
  useDvmRuns.setState((s) => {
    const prev = s.runs[key] ?? { status: "asking" as DvmStatus, ids: [], hints: {}, at: 0 };
    return { runs: { ...s.runs, [key]: { ...prev, ...patch } } };
  });
}

/** 返事（6300）の content から、投稿の id とリレーの手がかりを取り出す */
export function parseDvmResult(content: string): { ids: string[]; hints: Record<string, string> } {
  const ids: string[] = [];
  const hints: Record<string, string> = {};
  if (content.length > 200_000) return { ids, hints };
  try {
    const v: unknown = JSON.parse(content);
    if (!Array.isArray(v)) return { ids, hints };
    for (const t of v) {
      if (!Array.isArray(t) || t[0] !== "e" || typeof t[1] !== "string" || !HEX64.test(t[1]) || ids.includes(t[1])) continue;
      ids.push(t[1]);
      if (typeof t[2] === "string" && /^wss:\/\/[^\s]{1,200}$/.test(t[2])) hints[t[1]] = t[2];
      if (ids.length >= MAX_RESULTS) break;
    }
  } catch {
    // 読めない返事は空として扱う
  }
  return { ids, hints };
}

/** 7000 の知らせを読む（お金を求めているか・失敗か・途中か） */
export function readDvmStatus(e: NDKEvent): { code: string; text: string; wantsMoney: boolean } {
  const st = e.tags.find((t) => t[0] === "status");
  const code = str(st?.[1]);
  const text = cleanName(str(st?.[2]) || e.content || "").slice(0, 140);
  const wantsMoney = code === "payment-required" || e.tags.some((t) => t[0] === "amount" && isPaidAmount(t[1]));
  return { code, text, wantsMoney };
}

const inflight = new Map<string, Promise<void>>();

/** DVM に頼む（同じ DVM には同時に 1 つだけ）。force でないときは、新しい返事があればそれを使う */
/**
 * 「ためしに見る」で頼んでよいフィード（アプリの中の一覧から自分で選んだもの。このあいだだけ覚える）。
 * 頼む（kind 5300）と、自分の鍵で署名した依頼が公開のリレーに出る。ためしに見る画面はリンク（satsosnostr://dvm-feed/…）でも
 * 開くので、開いただけで頼むと、リンクを押しただけで「だれが押したか」が相手にわかり、相手の決めたリレーにもつないでいた
 */
const previewOk = new Set<string>();
export function allowDvmPreview(pubkey: string): void {
  previewOk.add(pubkey);
}
export const dvmPreviewAllowed = (pubkey: string) => previewOk.has(pubkey);

export function requestDvmFeed(pubkey: string, force = false): Promise<void> {
  const me = useAccount.getState().pubkey;
  const key = runKey(me, pubkey);
  const cur = useDvmRuns.getState().runs[key] ?? loadResult(key);
  if (cur && !useDvmRuns.getState().runs[key]) setRun(key, cur);
  if (!force && cur?.status === "done" && Date.now() - cur.at < FRESH_MS) return Promise.resolve();
  const running = inflight.get(key);
  if (running) return running;
  const p = ask(me, pubkey, key).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function ask(me: string | null, pubkey: string, key: string): Promise<void> {
  const info = useDvmInfos.getState().byPubkey[pubkey];
  if (info?.paid) return setRun(key, { status: "paid" });
  // 開き直した直後は、署名者の用意が少し遅れることがある（3 秒まで待つ）
  for (let i = 0; me && !ndk.signer && i < 15; i++) await new Promise((r) => setTimeout(r, 200));
  if (!me || !ndk.signer) return setRun(key, { status: "readonly" });
  setRun(key, { status: "asking", message: undefined });
  const relays = relayList();
  // 書き手を決めておく（署名を待つあいだにアカウントを切り替えたら、署名しない）
  const req = new NDKEvent(ndk, {
    kind: DVM_REQUEST,
    content: "",
    pubkey: me,
    tags: [["p", pubkey], ["relays", ...relays], ["param", "max_results", String(MAX_RESULTS)], ["param", "user", me]],
  });
  try {
    await signEvent(req);
  } catch (e) {
    return setRun(key, { status: "error", message: e instanceof Error ? e.message : String(e) });
  }
  const reason = `dvm:${req.id.slice(0, 8)}`;
  for (const r of relays) holdRelay(r, reason);
  const relaySet = NDKRelaySet.fromRelayUrls(relays, ndk);
  await new Promise<void>((resolve) => {
    let finished = false;
    const end = (patch: Partial<DvmRun>) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      sub.stop();
      for (const r of relays) releaseRelay(r, reason);
      setRun(key, patch);
      resolve();
    };
    const timer = setTimeout(() => end({ status: "timeout" }), WAIT_MS);
    const sub = ndk.subscribe(
      { kinds: [DVM_RESULT, DVM_STATUS], authors: [pubkey], "#e": [req.id] },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        relaySet,
        onEvent: (e) =>
          void verified(e).then((ok) => {
            if (!ok || finished || e.pubkey !== pubkey || !e.tags.some((t) => t[0] === "e" && t[1] === req.id)) return;
            if (e.kind === DVM_STATUS) {
              const st = readDvmStatus(e);
              // お金を求められたら、払わずにやめる（一覧でも「お金が要ります」と出し、足せないようにする）
              if (st.wantsMoney) {
                markPaid(pubkey);
                return end({ status: "paid", message: st.text });
              }
              if (st.code === "error") return end({ status: "error", message: st.text || t("DVM がうまく選べませんでした") });
              setRun(key, { status: "processing", message: st.text || undefined });
              return;
            }
            const { ids, hints } = parseDvmResult(e.content);
            try {
              kv.setItem(resultStoreKey(key), JSON.stringify({ ids, at: Date.now() }));
            } catch {}
            end({ status: "done", ids, hints, at: Date.now(), message: undefined });
          }),
      },
    );
    publishFast(req, { relaySet, timeoutMs: 12_000 })
      .then(() => !finished && setRun(key, { status: "waiting" }))
      .catch((e: unknown) => end({ status: "error", message: e instanceof Error ? e.message : String(e) }));
  });
}

// ─── 返事の投稿を取り寄せる ─────────────────────────────

/** 返事の id の投稿を、署名を確かめてから集める（並びは DVM の順） */
export function useDvmNotes(ids: string[], hints: Record<string, string>): { events: NDKEvent[]; loading: boolean } {
  const [got, setGot] = useState<{ key: string; byId: Record<string, NDKEvent>; loading: boolean }>({ key: "", byId: {}, loading: false });
  const key = ids.join(",");
  const relays = useRelayList();
  const relayKey = relays.join(",");
  useEffect(() => {
    if (!key) return;
    const list = key.split(",");
    const byId: Record<string, NDKEvent> = {};
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = (loading: boolean) => {
      timer = null;
      if (!stopped) setGot({ key, byId: { ...byId }, loading });
    };
    const take = (e: NDKEvent) => {
      if (byId[e.id] || !list.includes(e.id) || (e.kind !== 1 && e.kind !== 20)) return;
      void verified(e).then((ok) => {
        if (!ok || stopped || byId[e.id]) return;
        byId[e.id] = e;
        timer ??= setTimeout(() => flush(true), 150);
      });
    };
    const hinted = [...new Set(list.map((id) => hints[id]).filter(Boolean))].slice(0, 6);
    const extra = [...new Set([...relayKey.split(","), ...(usePrefs.getState().relayMode === "dev" ? [] : hinted)])];
    const subs: NDKSubscription[] = [];
    let left = 0;
    const done = () => {
      left -= 1;
      if (left <= 0) setTimeout(() => flush(false), 200);
    };
    for (let i = 0; i < list.length; i += 50) {
      const chunk = list.slice(i, i + 50);
      left += 2;
      subs.push(ndk.subscribe({ ids: chunk }, { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: take, onEose: done }));
      subs.push(
        ndk.subscribe(
          { ids: chunk },
          { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY, relaySet: NDKRelaySet.fromRelayUrls(extra, ndk), onEvent: take, onEose: done },
        ),
      );
    }
    const t = setTimeout(() => flush(false), 10_000);
    return () => {
      stopped = true;
      clearTimeout(t);
      if (timer) clearTimeout(timer);
      subs.forEach((s) => s.stop());
    };
    // hints は ids と一緒に変わる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, relayKey]);
  const cur = got.key === key ? got : { byId: {} as Record<string, NDKEvent>, loading: !!key };
  const events = useMemo(() => ids.map((id) => cur.byId[id]).filter((e): e is NDKEvent => !!e), [ids, cur.byId]);
  return { events, loading: cur.loading };
}
