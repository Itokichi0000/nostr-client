// 下書き（いくつでも残せる）。新しい投稿は書くたびにその下書きに保存し、「下書き」の一覧から開き直せる。
// 返信・引用の下書きは、同じ投稿への返信を開き直したときにも戻るよう、相手の投稿ごとに 1 つ
import { create } from "zustand";

import { kv } from "./kv";

export type Draft = {
  id: string;
  text: string;
  mentions: [string, string][];
  updatedAt: number;
  reply?: string;
  quote?: string;
  community?: string;
  /** 置き終わった添付（写真・動画） */
  media?: import("./upload").UploadedMedia[];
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

export function getDraft(id: string): Draft | undefined {
  return useDrafts.getState().drafts.find((d) => d.id === id);
}

/** 書き途中を保存する（空なら消す） */
export function saveDraft(d: Omit<Draft, "updatedAt">) {
  const rest = useDrafts.getState().drafts.filter((x) => x.id !== d.id);
  if (!d.text.trim()) {
    if (rest.length !== useDrafts.getState().drafts.length) persist(rest);
    return;
  }
  persist([...rest, { ...d, updatedAt: Date.now() }]);
}

export function removeDraft(id: string) {
  persist(useDrafts.getState().drafts.filter((d) => d.id !== id));
}

/** ほかの端末から届いた下書きを入れる（時刻はそのまま。nostr/draftSync.ts） */
export function putDraft(d: Draft) {
  persist([...useDrafts.getState().drafts.filter((x) => x.id !== d.id), d]);
}
