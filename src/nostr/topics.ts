// 話題（NIP-7D）：題のついた掲示板の話。kind 11（title タグに題、content に本文）、返信は NIP-22 のコメント（kind 1111）。
// 返信はいつも話題そのもの（いちばん上）に付ける（入れ子にしない）。Flotilla・Chachi と同じく、NIP-29 の部屋（h タグ）の中で使う：
// 部屋の話題・返信は、その部屋のリレーにだけ送り、そのリレーからだけ読む
import { NDKEvent, NDKRelaySet, NDKSubscriptionCacheUsage, type NDKFilter, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { commentTags } from "./actions";
import { groupKey, type GroupRef } from "./groups29";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { verified } from "./sigQueue";
import { signEvent } from "./signers";
import { MAX_TOPIC_TITLE, TOPIC_KIND } from "./topicKind";
import { t } from "@/i18n";

const COMMENT_KIND = 1111 as NDKKind;

export { MAX_TOPIC_TITLE, TOPIC_KIND, topicTitle } from "./topicKind";
export const MAX_TOPIC_BODY = 20_000;

/** 返信が指している話題の id（E、なければ e） */
function rootOf(e: NDKEvent): string | undefined {
  return e.tags.find((t) => t[0] === "E" && t[1])?.[1] ?? e.tags.find((t) => t[0] === "e" && t[1])?.[1];
}

const belongs = (e: NDKEvent, ref: GroupRef) => {
  const h = e.tags.filter((t) => t[0] === "h");
  return h.length === 1 && h[0][1] === ref.id;
};

function subscribeOn(relay: string, filters: NDKFilter[], onEvent: (e: NDKEvent) => void, onEose: () => void) {
  return ndk.subscribe(filters, {
    closeOnEose: false,
    cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
    relaySet: NDKRelaySet.fromRelayUrls([relay], ndk),
    onEvent,
    onEose,
  });
}

/** 送ったものを、リレーから戻る前に出す */
const localEcho = new Map<string, (e: NDKEvent) => void>();

/** 部屋の話題（新しい返信のあるものから）と、話題ごとの返信の数 */
export function useGroupTopics(ref: GroupRef | null): { topics: NDKEvent[]; replies: Map<string, { count: number; last: number }>; loading: boolean } {
  const key = ref ? groupKey(ref) : "";
  const [st, setSt] = useState<{ key: string; topics: NDKEvent[]; replies: Map<string, { count: number; last: number }>; loading: boolean }>({
    key: "",
    topics: [],
    replies: new Map(),
    loading: true,
  });
  useEffect(() => {
    if (!ref) return;
    const topics = new Map<string, NDKEvent>();
    const replies = new Map<string, Map<string, number>>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const counts = new Map([...replies].map(([id, m]) => [id, { count: m.size, last: Math.max(0, ...m.values()) }]));
      const list = [...topics.values()].sort(
        (a, b) => Math.max(b.created_at ?? 0, counts.get(b.id)?.last ?? 0) - Math.max(a.created_at ?? 0, counts.get(a.id)?.last ?? 0),
      );
      setSt({ key, topics: list.slice(0, 200), replies: counts, loading: false });
    };
    const record = (e: NDKEvent) => {
      if (!belongs(e, ref)) return;
      if (e.kind === TOPIC_KIND) topics.set(e.id, e);
      else {
        const root = rootOf(e);
        if (!root) return;
        const m = replies.get(root) ?? new Map<string, number>();
        m.set(e.id, e.created_at ?? 0);
        replies.set(root, m);
      }
      timer ??= setTimeout(flush, 150);
    };
    const sub = subscribeOn(
      ref.relay,
      [{ kinds: [TOPIC_KIND], "#h": [ref.id], limit: 200 } as NDKFilter, { kinds: [COMMENT_KIND], "#h": [ref.id], limit: 1000 } as NDKFilter],
      (e) => void verified(e).then((ok) => ok && record(e)),
      () => setTimeout(flush, 200),
    );
    localEcho.set(`${key}:topics`, record);
    const stop = setTimeout(flush, 8000);
    return () => {
      localEcho.delete(`${key}:topics`);
      clearTimeout(stop);
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [ref?.id, ref?.relay, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return st.key === key ? st : { topics: [], replies: new Map(), loading: true };
}

/** 1 つの話題と、その返信（古い順） */
export function useGroupTopic(ref: GroupRef | null, topicId: string | null): { topic: NDKEvent | null; replies: NDKEvent[]; loading: boolean } {
  const key = ref && topicId ? `${groupKey(ref)}:${topicId}` : "";
  const [st, setSt] = useState<{ key: string; topic: NDKEvent | null; replies: NDKEvent[]; loading: boolean }>({ key: "", topic: null, replies: [], loading: true });
  useEffect(() => {
    if (!ref || !topicId) return;
    let topic: NDKEvent | null = null;
    const replies = new Map<string, NDKEvent>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setSt({ key, topic, replies: [...replies.values()].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)).slice(-500), loading: false });
    };
    const record = (e: NDKEvent) => {
      if (!belongs(e, ref)) return;
      if (e.kind === TOPIC_KIND && e.id === topicId) topic = e;
      else if (e.kind === COMMENT_KIND && rootOf(e) === topicId) replies.set(e.id, e);
      else return;
      timer ??= setTimeout(flush, 120);
    };
    const sub = subscribeOn(
      ref.relay,
      [{ ids: [topicId] }, { kinds: [COMMENT_KIND], "#E": [topicId], limit: 500 } as NDKFilter, { kinds: [COMMENT_KIND], "#e": [topicId], limit: 500 } as NDKFilter],
      (e) => void verified(e).then((ok) => ok && record(e)),
      () => setTimeout(flush, 200),
    );
    localEcho.set(key, (e) => {
      record(e);
      if (timer) clearTimeout(timer);
      flush();
    });
    const stop = setTimeout(flush, 8000);
    return () => {
      localEcho.delete(key);
      clearTimeout(stop);
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [ref?.id, ref?.relay, topicId, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return st.key === key ? st : { topic: null, replies: [], loading: true };
}

async function sendToRoom(ref: GroupRef, kind: NDKKind, content: string, tags: string[][]): Promise<NDKEvent> {
  const me = ndk.signer?.pubkey;
  if (!me) throw new Error(t("署名方式でログインすると使えます"));
  const ev = new NDKEvent(ndk, { kind, content, tags: [["h", ref.id], ...tags], pubkey: me });
  await signEvent(ev);
  await publishFast(ev, { relaySet: NDKRelaySet.fromRelayUrls([ref.relay], ndk, false), timeoutMs: 12_000 });
  return ev;
}

/** 部屋に話題を立てる（題と本文） */
export async function createGroupTopic(ref: GroupRef, title: string, body: string): Promise<NDKEvent> {
  const heading = title.trim().slice(0, MAX_TOPIC_TITLE);
  if (!heading) throw new Error(t("話題の題を入れてください"));
  const ev = await sendToRoom(ref, TOPIC_KIND, body.trim().slice(0, MAX_TOPIC_BODY), [
    ["title", heading],
    ["alt", `話題：${heading}`], // i18n-ignore（ほかのアプリに送る説明）
  ]);
  localEcho.get(`${groupKey(ref)}:topics`)?.(ev);
  return ev;
}

/** 話題に返信する（NIP-22 のコメント。いつも話題そのものに付ける） */
export async function replyGroupTopic(ref: GroupRef, topic: NDKEvent, text: string): Promise<NDKEvent> {
  const body = text.trim().slice(0, MAX_TOPIC_BODY);
  if (!body) throw new Error(t("返信を書いてください"));
  if (!(await verified(topic))) throw new Error(t("話題の署名を確かめられませんでした"));
  if (topic.kind !== TOPIC_KIND || !belongs(topic, ref)) throw new Error(t("この部屋の話題にだけ返信できます"));
  const ev = await sendToRoom(ref, COMMENT_KIND, body, commentTags(topic));
  localEcho.get(`${groupKey(ref)}:${topic.id}`)?.(ev);
  localEcho.get(`${groupKey(ref)}:topics`)?.(ev);
  return ev;
}
