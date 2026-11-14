// ハイライト（NIP-84 kind 9802）：記事などの気に入った文に印を付けて、ひとことを添えて出す。
//   content：ハイライトした文
//   a：記事の座標（置き換え型のとき）、e：その版の id、r：Web のページの URL
//   p：書いた人（4 つ目に "author"）、context：まわりの段落、comment：添えたひとこと
// Noroshi のトップの「ハイライト」（今日の反応の多い投稿）とは別のもの
import { NDKEvent, NDKSubscriptionCacheUsage, nip19, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useRef, useState } from "react";

import { isHttpUrl } from "@/lib/openUrl";
import { coordOf } from "./addressable";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { subscribeRole } from "./relayUse";
import { verified } from "./sigQueue";
import { signEvent } from "./signers";
import { t } from "@/i18n";

export const HIGHLIGHT_KIND = 9802 as NDKKind;

/** ハイライトした文・まわりの段落・ひとことの長さの上限 */
export const MAX_HIGHLIGHT = 2000;
const MAX_CONTEXT = 4000;
export const MAX_COMMENT = 1000;

export type HighlightSource =
  | { type: "article"; coord: string; naddr: string; kind: number; author: string; eventId?: string }
  | { type: "note"; id: string }
  | { type: "url"; url: string };

export type HighlightInfo = {
  text: string;
  comment?: string;
  context?: string;
  /** ハイライトした文を書いた人（p の "author"、なければ最初の p） */
  author?: string;
  source: HighlightSource | null;
};

const HEX64 = /^[0-9a-f]{64}$/;

export function parseHighlight(e: Pick<NDKEvent, "content" | "tags">): HighlightInfo {
  const tag = (name: string) => e.tags.find((t) => t[0] === name && t[1]);
  const author = e.tags.find((t) => t[0] === "p" && t[3] === "author" && HEX64.test(t[1] ?? ""))?.[1] ?? e.tags.find((t) => t[0] === "p" && HEX64.test(t[1] ?? ""))?.[1];
  let source: HighlightSource | null = null;
  const a = tag("a")?.[1];
  const m = a?.match(/^(\d{1,6}):([0-9a-f]{64}):(.{0,200})$/);
  if (m) {
    try {
      source = {
        type: "article",
        coord: a!,
        kind: Number(m[1]),
        author: m[2],
        naddr: nip19.naddrEncode({ kind: Number(m[1]), pubkey: m[2], identifier: m[3] }),
        eventId: HEX64.test(tag("e")?.[1] ?? "") ? tag("e")![1] : undefined,
      };
    } catch {
      source = null;
    }
  }
  if (!source) {
    const id = tag("e")?.[1];
    if (id && HEX64.test(id)) source = { type: "note", id };
  }
  if (!source) {
    // NIP-84：r は "source" の印のものを先に。"mention" はひとことの中のリンク
    const r = e.tags.find((t) => t[0] === "r" && t[2] === "source")?.[1] ?? e.tags.find((t) => t[0] === "r" && t[2] !== "mention")?.[1];
    if (r && isHttpUrl(r)) source = { type: "url", url: r };
  }
  const comment = tag("comment")?.[1]?.slice(0, MAX_COMMENT);
  const context = tag("context")?.[1]?.slice(0, MAX_CONTEXT);
  return { text: e.content.slice(0, MAX_HIGHLIGHT), comment: comment || undefined, context: context || undefined, author, source };
}

/** 記事（置き換え型）の文をハイライトとして出す */
export async function publishHighlight(input: { article: NDKEvent; text: string; context?: string; comment?: string }): Promise<NDKEvent> {
  const me = ndk.signer?.pubkey;
  if (!me) throw new Error(t("署名方式でログインすると使えます"));
  const text = input.text.trim().slice(0, MAX_HIGHLIGHT);
  if (!text) throw new Error(t("ハイライトする文を選んでください"));
  if (!(await verified(input.article))) throw new Error(t("記事の署名が確かめられないので、ハイライトしませんでした"));
  const relay = input.article.relay?.url ?? "";
  const tags: string[][] = [];
  if (input.article.isParamReplaceable()) tags.push(["a", coordOf(input.article), relay]);
  tags.push(["e", input.article.id, relay]);
  tags.push(["p", input.article.pubkey, "", "author"]);
  const context = input.context?.trim().slice(0, MAX_CONTEXT);
  if (context && context !== text) tags.push(["context", context]);
  const comment = input.comment?.trim().slice(0, MAX_COMMENT);
  if (comment) tags.push(["comment", comment]);
  const title = input.article.tagValue("title");
  tags.push(["alt", `ハイライト：「${text.slice(0, 80)}」${title ? `（${title.slice(0, 80)}）` : ""}`]); // i18n-ignore（イベントの中身）
  const ev = new NDKEvent(ndk, { kind: HIGHLIGHT_KIND, content: text, tags, pubkey: me });
  await signEvent(ev);
  await publishFast(ev);
  return ev;
}

/**
 * 記事に付いたハイライト（署名を確かめたもの、新しい順）。開いているあいだ聞き続ける。
 * 自分が出したばかりのものは add で先に入れる
 */
export function useArticleHighlights(article: NDKEvent | null | undefined): { highlights: NDKEvent[]; add: (e: NDKEvent) => void } {
  const coord = article?.isParamReplaceable() ? coordOf(article) : null;
  const id = article?.id;
  const [st, setSt] = useState<{ key: string; list: NDKEvent[] }>({ key: "", list: [] });
  const key = coord ?? id ?? "";
  // 届いたもの（自分が出したばかりのものも入れる）。記事が替わったら作り直す
  const found = useRef<{ key: string; map: Map<string, NDKEvent> }>({ key: "", map: new Map() });
  const flushRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!key) return;
    const box = { key, map: new Map<string, NDKEvent>() };
    found.current = box;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setSt({ key, list: [...box.map.values()].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0)) });
    };
    flushRef.current = flush;
    // 書き手のない問い合わせなので、ふだん読むリレーにだけ聞く（NDK に任せると、DM 用リレー・部屋・検索のリレーにも送っていた）
    const sub = subscribeRole(
      coord ? { kinds: [HIGHLIGHT_KIND], "#a": [coord], limit: 300 } : { kinds: [HIGHLIGHT_KIND], "#e": [id!], limit: 300 },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) =>
          void verified(e).then((ok) => {
            if (!ok || box.map.has(e.id)) return;
            box.map.set(e.id, e);
            timer ??= setTimeout(flush, 150);
          }),
      },
      "general",
    );
    return () => {
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [key, coord, id]);
  const add = (e: NDKEvent) => {
    if (found.current.key !== key || found.current.map.has(e.id)) return;
    found.current.map.set(e.id, e);
    flushRef.current();
  };
  return { highlights: st.key === key ? st.list : [], add };
}
