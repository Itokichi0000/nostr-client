// 絵馬（願いごと 1 つ）とだるま（目標 1 つ。書いたら片目、かなったら両目）。プロフィール（kind 0）には入れず、
// NIP-78 のアプリのデータ（kind 30078、置き換え型）に自分の分を出す。d は noroshi-ema / noroshi-daruma、中身は JSON。
// ほかのアプリでも意味がわかるよう alt タグ（NIP-31）に文を入れる。読むのは署名を確かめた、いちばん新しいもの
import { NDKEvent, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";
import { create } from "zustand";

import { cleanName } from "@/lib/format";
import { useAddressables } from "./addressable";
import { ndk } from "./ndk";
import { signAndPublishReplaceable } from "./signers";

export const WISH_KIND = 30078;
export const EMA_D = "noroshi-ema";
export const DARUMA_D = "noroshi-daruma";
/** 願いごと・目標の文字数の上限 */
export const MAX_WISH = 50;

export type Ema = { wish: string; at: number };
export type Daruma = { goal: string; done: boolean; at: number };

/** 他人が書いた文：見えない文字などを取り、上限で切る */
const clean = (v: unknown) => (typeof v === "string" ? [...cleanName(v)].slice(0, MAX_WISH).join("") : "");

function readJson(e: NDKEvent): Record<string, unknown> | null {
  if (!e.content || e.content.length > 2000) return null;
  try {
    const v = JSON.parse(e.content) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function parseEma(e: NDKEvent | undefined): Ema | null {
  if (!e || e.kind !== WISH_KIND || e.tagValue("d") !== EMA_D) return null;
  const wish = clean(readJson(e)?.wish);
  return wish ? { wish, at: e.created_at ?? 0 } : null;
}

export function parseDaruma(e: NDKEvent | undefined): Daruma | null {
  if (!e || e.kind !== WISH_KIND || e.tagValue("d") !== DARUMA_D) return null;
  const v = readJson(e);
  const goal = clean(v?.goal);
  return goal ? { goal, done: v?.done === true, at: e.created_at ?? 0 } : null;
}

/** 出し直したら読み直す（人ごとの数） */
const useRevision = create<{ rev: Record<string, number> }>()(() => ({ rev: {} }));
const bump = (pubkey: string) => useRevision.setState((s) => ({ rev: { ...s.rev, [pubkey]: (s.rev[pubkey] ?? 0) + 1 } }));

/** その人の絵馬とだるま（署名を確かめた、それぞれいちばん新しいもの） */
export function useWishes(pubkey: string | null | undefined): { ema: Ema | null; daruma: Daruma | null; emaAt: number; darumaAt: number; loading: boolean } {
  const rev = useRevision((s) => (pubkey ? (s.rev[pubkey] ?? 0) : 0));
  const filters = useMemo<NDKFilter[] | null>(
    () => (pubkey ? [{ kinds: [WISH_KIND], authors: [pubkey], "#d": [EMA_D, DARUMA_D] } as NDKFilter] : null),
    [pubkey],
  );
  const { events, loading } = useAddressables(filters, `${pubkey ?? ""}:${rev}`);
  return useMemo(() => {
    const ema = events.find((e) => e.tagValue("d") === EMA_D);
    const daruma = events.find((e) => e.tagValue("d") === DARUMA_D);
    return {
      ema: parseEma(ema),
      daruma: parseDaruma(daruma),
      // 下ろしたもの（中身が空）でも、出し直すときはこれより新しい時刻にする
      emaAt: ema?.created_at ?? 0,
      darumaAt: daruma?.created_at ?? 0,
      loading,
    };
  }, [events, loading]);
}

async function publishWish(me: string, d: string, body: Record<string, unknown> | null, alt: string, after: number) {
  const event = new NDKEvent(ndk, {
    kind: WISH_KIND,
    pubkey: me,
    content: body ? JSON.stringify(body) : "",
    tags: [
      ["d", d],
      ["alt", alt],
    ],
  });
  await signAndPublishReplaceable(event, after + 1);
  bump(me);
}

/** 絵馬を掛ける（空の文なら下ろす） */
export async function publishEma(me: string, wish: string, after = 0): Promise<void> {
  const w = clean(wish);
  await publishWish(me, EMA_D, w ? { v: 1, wish: w } : null, w ? `絵馬：${w}` : "絵馬を下ろしました", after);
}

/** だるまに目を入れる（done で両目。空の目標なら下ろす） */
export async function publishDaruma(me: string, goal: string, done: boolean, after = 0): Promise<void> {
  const g = clean(goal);
  await publishWish(
    me,
    DARUMA_D,
    g ? { v: 1, goal: g, done } : null,
    g ? `だるま（${done ? "かないました" : "願かけ中"}）：${g}` : "だるまを下ろしました",
    after,
  );
}
