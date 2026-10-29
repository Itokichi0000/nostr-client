// この端末で隠す投稿の id：自分で消したもの・署名が偽物だとわかったもの・通報したもの。一覧（NoteList）はこれを見て出さない
import { create } from "zustand";

import { kv } from "@/lib/kv";

/** 通報した投稿の id（端末に覚えて、開き直しても隠す。新しいものから MAX_REPORTED 件） */
const REPORTED_KEY = "noroshi.reported";
const MAX_REPORTED = 500;

function readReported(): string[] {
  try {
    const list: unknown = JSON.parse(kv.getItem(REPORTED_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string" && /^[0-9a-f]{64}$/.test(x)) : [];
  } catch {
    return [];
  }
}

export const useDeleted = create<{ ids: Record<string, true> }>()(() => ({
  ids: Object.fromEntries(readReported().map((id) => [id, true as const])),
}));

export function hideEvent(id: string) {
  useDeleted.setState((s) => (s.ids[id] ? s : { ids: { ...s.ids, [id]: true } }));
}

/** 署名が偽物だったので隠した id（あとで同じ id の本物が届いたら戻す。自分で消したものは戻さない） */
const forgedHidden = new Set<string>();

export function hideForged(id: string) {
  if (useDeleted.getState().ids[id]) return;
  forgedHidden.add(id);
  hideEvent(id);
}

export function unhideForged(id: string) {
  if (!forgedHidden.delete(id)) return;
  useDeleted.setState((s) => {
    const { [id]: _, ...rest } = s.ids;
    return { ids: rest };
  });
}

/** 通報した投稿を隠す（App Store のガイドライン 1.2：通報したものはすぐ見えなくする） */
export function hideReported(id: string) {
  const list = [id, ...readReported().filter((x) => x !== id)].slice(0, MAX_REPORTED);
  try {
    kv.setItem(REPORTED_KEY, JSON.stringify(list));
  } catch {}
  hideEvent(id);
}
