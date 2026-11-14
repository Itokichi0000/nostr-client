// 投票（NIP-88）。投票そのものは kind 1068（content が問い、option タグが選択肢、polltype・endsAt・relay）、
// 答えは kind 1018（e に投票、response に選んだ選択肢の id）。数えるのは 1 人につきいちばん新しい答えだけ、締め切り後の答えは数えない。
// 投票の relay タグは投票を作った人が決めたリレーなので、投票が画面に出ただけではつながない（10-69 章。開いた人の IP が
// 相手の決めたリレーにわかり、そのリレーがつながったまま残っていた）。答えはふだんのリレーで数え、自分が投票したときだけ使う
import { NDKEvent, NDKRelaySet, NDKSubscriptionCacheUsage, type NDKKind, type NDKSubscription, type NDKSubscriptionOptions } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useRef, useState } from "react";

import { usePrefs } from "@/lib/prefs";
import { isSafeRelayUrl } from "@/lib/relayUrl";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { relaySetNow } from "./relayHealth";
import { relaysFor, subscribeRole } from "./relayUse";
import { signEvent } from "./signers";
import { t } from "@/i18n";

export const POLL_KIND = 1068 as NDKKind;
export const POLL_RESPONSE_KIND = 1018 as NDKKind;

export type PollOption = { id: string; label: string };
export type Poll = { options: PollOption[]; multiple: boolean; endsAt?: number; relays: string[] };

export function parsePoll(e: NDKEvent): Poll | null {
  if (e.kind !== POLL_KIND) return null;
  const options = e.tags
    .filter((t) => t[0] === "option" && t[1] && t[2])
    .map((t) => ({ id: t[1].slice(0, 32), label: t[2].slice(0, 120) }))
    .slice(0, 20);
  if (options.length < 2) return null;
  const ends = Number(e.tags.find((t) => t[0] === "endsAt")?.[1]);
  return {
    options,
    multiple: e.tags.find((t) => t[0] === "polltype")?.[1] === "multiplechoice",
    endsAt: Number.isFinite(ends) && ends > 0 ? ends : undefined,
    relays: e.tags
      .filter((t) => t[0] === "relay" && typeof t[1] === "string" && t[1].length <= 200 && /^wss?:\/\//.test(t[1]))
      .map((t) => t[1])
      .slice(0, MAX_POLL_RELAYS),
  };
}

/** 投票の relay タグから使うリレーの数 */
const MAX_POLL_RELAYS = 4;

/** 投票の relay タグのうち、つないでよいもの（家の中・このパソコンを指すものは使わない。開発のテスト用リレーのときはそのまま） */
function pollRelays(poll: Poll): string[] {
  const { relayMode, relays } = usePrefs.getState();
  return relayMode === "dev" ? poll.relays : poll.relays.filter((u) => isSafeRelayUrl(u, relays));
}

/** 投稿画面から：投票のタグ（選択肢は 2〜6 つ。id は短い文字列） */
export function pollTags(labels: string[], multiple: boolean, endsAt: number | undefined, relays: string[]): string[][] {
  const tags = labels.map((label, i) => ["option", `o${i + 1}`, label.trim()]);
  tags.push(["polltype", multiple ? "multiplechoice" : "singlechoice"]);
  if (endsAt) tags.push(["endsAt", String(endsAt)]);
  for (const r of relays.slice(0, 4)) tags.push(["relay", r]);
  return tags;
}

export type PollResult = { counts: Record<string, number>; voters: number; mine: string[] };

/**
 * 投票の答えを数える（届くたびに数え直す）。読むのはふだんのリレー。withPollRelays（この画面で投票した）のときだけ、
 * 投票の relay タグのリレーも読む（投票したときに、もうそこへ送っている）
 */
export function usePollResult(event: NDKEvent, poll: Poll | null, me: string | null, withPollRelays = false): PollResult {
  const [answers, setAnswers] = useState<Map<string, { at: number; ids: string[] }>>(new Map());
  const relayKey = withPollRelays && poll ? pollRelays(poll).join(",") : "";
  const kept = useRef<{ id: string; latest: Map<string, { at: number; ids: string[] }> } | null>(null);
  useEffect(() => {
    if (!poll) return;
    // 投票したあとに読むリレーを足して作り直しても、数えた答えは残す
    if (kept.current?.id !== event.id) kept.current = { id: event.id, latest: new Map() };
    const latest = kept.current.latest;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setAnswers(new Map(latest));
    };
    // 作り直す前に数えて、まだ画面に出していなかった分（前の購読の待ちは止めた）も出す
    if (latest.size > 0) timer = setTimeout(flush, 0);
    const relays = relayKey ? relayKey.split(",") : [];
    const filter = { kinds: [POLL_RESPONSE_KIND], "#e": [event.id], limit: 1000 };
    const opts: NDKSubscriptionOptions = {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (r) => {
        const at = r.created_at ?? 0;
        if (poll.endsAt && at > poll.endsAt) return;
        const prev = latest.get(r.pubkey);
        if (prev && prev.at >= at) return;
        const ids = r.tags.filter((t) => t[0] === "response" && t[1]).map((t) => t[1]);
        latest.set(r.pubkey, { at, ids: poll.multiple ? [...new Set(ids)] : ids.slice(0, 1) });
        timer ??= setTimeout(flush, 200);
      },
    };
    const sub: NDKSubscription =
      relays.length > 0 ? ndk.subscribe(filter, { ...opts, relaySet: relaySetNow([...new Set([...relaysFor("general"), ...relays])]) }) : subscribeRole(filter, opts, "general");
    return () => {
      if (timer) clearTimeout(timer);
      sub.stop();
    };
    // 投票の中身は id で決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id, relayKey, !!poll]);
  return useMemo(() => {
    // 選択肢の id は投票を作った人が書いたもの。「constructor」などで数が壊れないよう、プロトタイプのない入れ物で数える
    const counts: Record<string, number> = Object.create(null) as Record<string, number>;
    const valid = new Set(poll?.options.map((o) => o.id));
    for (const { ids } of answers.values()) for (const id of ids) if (valid.has(id)) counts[id] = (counts[id] ?? 0) + 1;
    return { counts, voters: answers.size, mine: (me && answers.get(me)?.ids) || [] };
  }, [answers, poll, me]);
}

/** 投票する（前の答えは、新しい答えで置き換わる） */
export async function vote(event: NDKEvent, poll: Poll, optionIds: string[]): Promise<void> {
  if (!ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  if (optionIds.length === 0) throw new Error(t("選択肢を選んでください"));
  if (poll.endsAt && poll.endsAt * 1000 < Date.now()) throw new Error(t("この投票は締め切られました"));
  const r = new NDKEvent(ndk, {
    kind: POLL_RESPONSE_KIND,
    content: "",
    tags: [["e", event.id], ...(poll.multiple ? optionIds : optionIds.slice(0, 1)).map((id) => ["response", id])],
  });
  await signEvent(r);
  // つなぐのは publishFast（リレーごとに connectNow）。投票の relay タグのリレーは、つないでよいものだけ
  const extra = pollRelays(poll);
  const relays = extra.length > 0 ? NDKRelaySet.fromRelayUrls([...new Set([...extra, ...(ndk.explicitRelayUrls ?? [])])], ndk, false) : undefined;
  await publishFast(r, { relaySet: relays });
}
