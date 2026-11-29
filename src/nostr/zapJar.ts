// 投げ銭の瓶（遊び機能 zapJar。初期オフ）：NIP-75 の Zap ゴール（kind 9041）。前に外した Zap ゴール（CLAUDE.md 10-34 章）の作り直し。
// - 読む：その人のいちばん新しい、まだ締め切っていない瓶（署名を確かめたもの。消したもの（NIP-09）は出さない）。10 分おぼえる
// - 集まった額：瓶への Zap の受領（kind 9735 の #e）を、readZapReceipt で確かめ、同じ Zap リクエストは 1 回だけ数える（reactMath.ts の sumGoalZaps）。
//   受領の署名と、受領を書いたのが瓶を置いた人の Lightning アドレスのサーバーかも確かめる（zapProvider.ts。開発のリレーでも確かめる）
// - 作る：題・目標の額・締め切り（なくてもよい）。relays タグは、この瓶を送るリレー（受領を読む手がかり）
// - Zap は瓶のイベントへ（いまの Zap の画面 /zap?event=<瓶の id>。払い方は作り直さない）
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { t } from "@/i18n";
import { GOAL_KIND, goalOpen, goalTags, parseGoal, sumGoalZaps, type Goal } from "@/lib/play/reactMath";
import { deleteNote, useDeleted } from "./actions";
import { genuineGate } from "./genuineCopies";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { publicTargetUrls } from "./publishTargets";
import { subscribeRole } from "./relayUse";
import { verified } from "./sigQueue";
import { signEvent } from "./signers";
import { readZapReceipt } from "./zapReceipt";
import { isOwnZapProvider } from "./zapProvider";

const TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; goal: Goal | null; event: NDKEvent | null }>();
const MAX_CACHE = 200;

type Found = { goal: Goal | null; event: NDKEvent | null; loading: boolean };

/** 10 分以内に読んだ結果（なければ null） */
function freshHit(pubkey: string) {
  const hit = cache.get(pubkey);
  return hit && Date.now() - hit.at < TTL_MS ? hit : null;
}

/** その人のいちばん新しい、まだ受け付けている瓶（なければ null）。refresh を変えると読み直す */
export function useOpenGoal(pubkey: string, refresh = 0): Found {
  const deleted = useDeleted((s) => s.ids);
  const key = `${pubkey}:${refresh}`;
  const [found, setFound] = useState<(Found & { key: string }) | null>(null);
  useEffect(() => {
    if (refresh === 0 && freshHit(pubkey)) return;
    let stopped = false;
    let best: { goal: Goal; event: NDKEvent } | null = null;
    const gate = genuineGate((e) => {
      if (e.pubkey !== pubkey) return;
      const goal = parseGoal(e.rawEvent());
      if (!goal || !goalOpen(goal, Math.floor(Date.now() / 1000))) return;
      if (!best || goal.createdAt > best.goal.createdAt) best = { goal, event: e };
    });
    const done = () => {
      if (stopped) return;
      stopped = true;
      const b = best as { goal: Goal; event: NDKEvent } | null;
      cache.set(pubkey, { at: Date.now(), goal: b?.goal ?? null, event: b?.event ?? null });
      if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string);
      setFound({ key: `${pubkey}:${refresh}`, goal: b?.goal ?? null, event: b?.event ?? null, loading: false });
    };
    const sub = ndk.subscribe(
      { kinds: [GOAL_KIND as NDKKind], authors: [pubkey], limit: 10 },
      { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: gate.event, onEventDup: (e, relay) => gate.dup(e, relay), onEose: () => setTimeout(done, 400) },
    );
    // リレーが EOSE を返さなくても、待ち続けない
    const timer = setTimeout(done, 8000);
    return () => {
      stopped = true;
      clearTimeout(timer);
      sub.stop();
    };
  }, [pubkey, refresh]);
  const hit = refresh === 0 ? freshHit(pubkey) : null;
  // 覚えた結果（瓶を置いた・読み終えたときに書く）を先に使う
  const result: Found = hit ? { goal: hit.goal, event: hit.event, loading: false } : found?.key === key ? found : { goal: null, event: null, loading: true };
  if (result.goal && deleted[result.goal.id]) return { goal: null, event: null, loading: false };
  return result;
}

/** 瓶に集まった額（sats）と、Zap した人の数 */
export function useGoalRaised(goal: Goal | null): { sats: number; count: number } {
  const [raised, setRaised] = useState({ sats: 0, count: 0 });
  const id = goal?.id;
  const owner = goal?.pubkey;
  useEffect(() => {
    if (!id || !owner) return;
    const zaps: { requestId: string; sats: number; eventId?: string }[] = [];
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      if (!stopped) setRaised(sumGoalZaps(zaps, id));
    };
    const accept = async (receipt: NDKEvent) => {
      const zap = readZapReceipt(receipt);
      if (!zap || zap.eventId !== id) return;
      // 受領の署名（購読は確かめずに渡してくる）と、書いたのが瓶の持ち主の Zap のサーバーかを確かめてから数える
      if (!(await verified(receipt, false)) || !(await isOwnZapProvider(owner, receipt.pubkey))) return;
      if (stopped) return;
      zaps.push({ requestId: zap.requestId, sats: zap.sats, eventId: zap.eventId });
      if (!timer) timer = setTimeout(flush, 150);
    };
    // 数えるだけ（名前は出さない）。受領の中の Zap リクエストの署名は readZapReceipt が確かめる
    const sub = subscribeRole(
      { kinds: [NDKKind.Zap], "#e": [id], limit: 500 },
      { closeOnEose: false, skipVerification: true, dontSaveToCache: true, cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY, onEvent: (e) => void accept(e) },
      "general",
    );
    return () => {
      stopped = true;
      sub.stop();
      if (timer) clearTimeout(timer);
    };
  }, [id, owner]);
  return raised;
}

/** 瓶を置く（kind 9041 を署名して送る）。置いた瓶を返す */
export async function createGoal(input: { title: string; sats: number; closedAt?: number; summary?: string }): Promise<Goal> {
  const signer = ndk.signer;
  if (!signer) throw new Error(t("署名方式でログインすると使えます"));
  const title = input.title.trim();
  if (!title) throw new Error(t("瓶の題を入れてください"));
  if (!(input.sats >= 1)) throw new Error(t("目標の額を 1 sats 以上で入れてください"));
  const ev = new NDKEvent(ndk, { kind: GOAL_KIND, content: title, tags: [] });
  const me = (await signer.user()).pubkey;
  ev.pubkey = me;
  const relays = publicTargetUrls(ev).slice(0, 6);
  ev.tags = goalTags({ sats: input.sats, relays, closedAt: input.closedAt, summary: input.summary });
  await signEvent(ev);
  await publishFast(ev);
  const goal = parseGoal(ev.rawEvent());
  if (!goal) throw new Error(t("瓶を作れませんでした"));
  cache.set(me, { at: Date.now(), goal, event: ev });
  return goal;
}

/** 瓶をしまう（NIP-09 の削除依頼。リレーによっては残ることがあります） */
export async function removeGoal(event: NDKEvent): Promise<void> {
  await deleteNote(event);
  cache.delete(event.pubkey);
}
