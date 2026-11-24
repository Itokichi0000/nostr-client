// 下書き（いくつでも残せる）。新しい投稿は書くたびにその下書きに保存し、「下書き」の一覧から開き直せる。
// 返信・引用の下書きは、同じ投稿への返信を開き直したときにも戻るよう、相手の投稿ごとに 1 つ。
// 下書きはアカウントごと（owner。投稿するアカウント）。同じ id（返信先ごとの id）でも、アカウントが違えば別の下書き。
// 前の版の下書き（owner なし）は、どのアカウントの一覧にも出すが、ほかの端末へは送らない（だれのものかわからない）。
// 秘密鍵（nsec1…）が入った文は端末に書かない（前に書いた版を残す。lib/secretText.ts）
import { create } from "zustand";

import { kv } from "./kv";
import { findSecret } from "./secretText";

/**
 * 投稿の設定（閲覧注意・消える・投票・予約の時刻）。この端末の下書きにだけ残す（ほかの端末へはそろえない）。
 * 読むのは readDraftOpts だけ（形・長さを確かめる）
 */
export type DraftOpts = {
  /** 閲覧注意のわけ（空でもよい） */
  warning?: string;
  /** 消えるまでの秒 */
  expireSec?: number;
  poll?: { options: string[]; multiple: boolean; ends: number | null };
  /** 予約の時刻（秒） */
  sendAt?: number;
};

const MAX_POLL_OPTIONS = 6;
const MAX_POLL_TEXT = 80;

/** 保存してあった投稿の設定を読む（形のちがうもの・知らない値は捨てる） */
export function readDraftOpts(raw: unknown): DraftOpts {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const out: DraftOpts = {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
  // 入力欄に長さの上限はないので、ふつうに打てる長さでは切らない（壊れた値だけを止める）
  if (typeof r.warning === "string") out.warning = r.warning.slice(0, 2000);
  const expire = num(r.expireSec);
  if (expire) out.expireSec = expire;
  const sendAt = num(r.sendAt);
  if (sendAt) out.sendAt = Math.floor(sendAt);
  if (r.poll && typeof r.poll === "object") {
    const p = r.poll as Record<string, unknown>;
    if (Array.isArray(p.options)) {
      const options = p.options.filter((o): o is string => typeof o === "string").slice(0, MAX_POLL_OPTIONS).map((o) => o.slice(0, MAX_POLL_TEXT));
      while (options.length < 2) options.push("");
      out.poll = { options, multiple: p.multiple === true, ends: p.ends === null ? null : (num(p.ends) ?? 86400) };
    }
  }
  return out;
}

export type Draft = {
  id: string;
  /** 投稿するアカウント（前の版の下書きにはない） */
  owner?: string;
  text: string;
  mentions: [string, string][];
  updatedAt: number;
  reply?: string;
  quote?: string;
  community?: string;
  /** 置き終わった添付（写真・動画） */
  media?: import("./upload").UploadedMedia[];
  /** 投稿の設定（閲覧注意・消える・投票・予約の時刻） */
  opts?: DraftOpts;
};

const KEY = "noroshi.drafts.v1";
/** 以前の版の、新しい投稿の下書き（1 つだけ） */
const LEGACY_NEW = "sats-os-nostr.draft.new";
/** 残しておく数（古いものから消す） */
const MAX_DRAFTS = 50;

function load(): Draft[] {
  let list: Draft[] = [];
  try {
    const v = JSON.parse(kv.getItem(KEY) ?? "[]") as unknown;
    if (Array.isArray(v)) list = v as Draft[];
  } catch {
    list = [];
  }
  // 以前の版の下書きを一覧に移す
  const legacy = kv.getItem(LEGACY_NEW);
  if (legacy) {
    try {
      const d = JSON.parse(legacy) as { text?: string; mentions?: [string, string][] };
      if (typeof d.text === "string" && d.text.trim())
        list.push({ id: "legacy", text: d.text, mentions: Array.isArray(d.mentions) ? d.mentions : [], updatedAt: Date.now() });
    } catch {
      if (legacy.trim()) list.push({ id: "legacy", text: legacy, mentions: [], updatedAt: Date.now() });
    }
    kv.removeItem(LEGACY_NEW);
    kv.setItem(KEY, JSON.stringify(list));
  }
  return list;
}

export const useDrafts = create<{ drafts: Draft[] }>()(() => ({ drafts: load() }));

function persist(drafts: Draft[]) {
  const sorted = [...drafts].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_DRAFTS);
  useDrafts.setState({ drafts: sorted });
  kv.setItem(KEY, JSON.stringify(sorted));
}

export const newDraftId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** そのアカウントの一覧に出す下書きか（そのアカウントのものと、前の版の owner のないもの） */
export const draftVisibleTo = (d: Draft, owner: string | null | undefined) => !d.owner || d.owner === owner;

/** 同じ下書きか（同じ id で、同じアカウントのもの。前の版の owner のないものは、どのアカウントのものとしても扱う） */
const sameDraft = (d: Draft, id: string, owner: string | null | undefined) => d.id === id && draftVisibleTo(d, owner);

/** その id の下書き（そのアカウントのものを先に） */
export function getDraft(id: string, owner: string | null | undefined): Draft | undefined {
  const all = useDrafts.getState().drafts;
  return all.find((d) => d.id === id && !!owner && d.owner === owner) ?? all.find((d) => d.id === id && !d.owner);
}

/** 秘密鍵（nsec1…・ncryptsec1…）が入っている下書きか（本文・画像の説明・閲覧注意のわけ・投票の選択肢） */
export const draftHasSecret = (d: Pick<Draft, "text" | "media" | "opts">) =>
  !!findSecret(d.text) ||
  (d.media ?? []).some((m) => !!findSecret(m.alt)) ||
  !!findSecret(d.opts?.warning) ||
  (d.opts?.poll?.options ?? []).some((o) => !!findSecret(o));

/** 書き途中を保存する（本文も添付もなければ消す）。秘密鍵が入っていたら書かない（前に書いた版を残す） */
export function saveDraft(d: Omit<Draft, "updatedAt">) {
  if (draftHasSecret(d)) return;
  const rest = useDrafts.getState().drafts.filter((x) => !sameDraft(x, d.id, d.owner));
  // 写真・落書きだけの下書きも残す（「下書き保存済み」と出すのに、閉じると何も残らなかった）
  if (!d.text.trim() && !(d.media?.length) && !(d.opts?.poll?.options ?? []).some((o) => o.trim())) {
    if (rest.length !== useDrafts.getState().drafts.length) persist(rest);
    return;
  }
  persist([...rest, { ...d, updatedAt: Date.now() }]);
}

export function removeDraft(id: string, owner: string | null | undefined) {
  persist(useDrafts.getState().drafts.filter((d) => !sameDraft(d, id, owner)));
}

/** ほかの端末から届いた下書き・消して戻した下書きを入れる（時刻はそのまま。nostr/draftSync.ts） */
export function putDraft(d: Draft) {
  if (draftHasSecret(d)) return;
  persist([...useDrafts.getState().drafts.filter((x) => !sameDraft(x, d.id, d.owner)), d]);
}

/** ログアウト・アカウントを消すとき：そのアカウントの下書きを消す */
export function forgetDrafts(owner: string) {
  const all = useDrafts.getState().drafts;
  const rest = all.filter((d) => d.owner !== owner);
  if (rest.length !== all.length) persist(rest);
}
