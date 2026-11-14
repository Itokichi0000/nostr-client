// 長い記事（NIP-23）を書く・読む。公開した記事は kind 30023、下書きは kind 30024（どちらも d で同じ記事を指し、書き直すと置き換わる）。
// 本文は Markdown。題は title、まとめは summary、見出しの画像は image、はじめて公開した時刻は published_at、ハッシュタグは t
import { NDKEvent, nip19, type NDKFilter, type NDKKind } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";

import { isMediaUrl } from "@/lib/mediaUrl";
import { cancelAddressable, useWithoutCancelled } from "./addressDeletions";
import { coordOf, useAddressables } from "./addressable";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { signAndPublishReplaceable, signEvent } from "./signers";
import { t } from "@/i18n";

export const ARTICLE_KIND = 30023 as NDKKind;
export const ARTICLE_DRAFT_KIND = 30024 as NDKKind;

/** 題・まとめ・本文の長さの上限（リレーが受け取らない大きさにしない） */
export const MAX_TITLE = 200;
export const MAX_SUMMARY = 600;
export const MAX_BODY = 100_000;
const MAX_TAGS = 10;

export type ArticleInput = {
  /** 書き直すときは、その記事の d */
  d?: string;
  title: string;
  summary: string;
  image?: string;
  content: string;
  hashtags: string[];
};

export type ArticleInfo = {
  d: string;
  title: string;
  summary: string;
  image?: string;
  /** はじめて公開した時刻（なければ書いた時刻） */
  publishedAt: number;
  hashtags: string[];
  draft: boolean;
  coord: string;
  naddr: string;
};

export function parseArticle(e: NDKEvent): ArticleInfo | null {
  if (e.kind !== ARTICLE_KIND && e.kind !== ARTICLE_DRAFT_KIND) return null;
  const d = e.tagValue("d");
  if (d === undefined) return null;
  // 他人が書いた d は長さが決まっていない。長すぎると naddr にできず投げる（描いている途中だとエラーの画面になる）
  let naddr: string;
  try {
    naddr = nip19.naddrEncode({ kind: e.kind ?? ARTICLE_KIND, pubkey: e.pubkey, identifier: d });
  } catch {
    return null;
  }
  const image = e.tagValue("image");
  const published = Number(e.tagValue("published_at"));
  return {
    d,
    title: (e.tagValue("title") || "").slice(0, MAX_TITLE),
    summary: (e.tagValue("summary") || "").slice(0, MAX_SUMMARY),
    image: isMediaUrl(image) ? image : undefined,
    publishedAt: Number.isFinite(published) && published > 0 ? published : (e.created_at ?? 0),
    hashtags: [...new Set(e.tags.filter((t) => t[0] === "t" && t[1]).map((t) => t[1].slice(0, 60)))].slice(0, MAX_TAGS),
    draft: e.kind === ARTICLE_DRAFT_KIND,
    coord: coordOf(e),
    naddr,
  };
}

/** 「#a #b」「a, b」などから、ハッシュタグを取り出す（小文字・重なりなし・10 個まで） */
export function splitHashtags(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,、，#＃]+/)
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length > 0 && t.length <= 60),
    ),
  ].slice(0, MAX_TAGS);
}

/** 新しい記事の d（題から短い名前を作り、重ならないように後ろに乱数） */
function newD(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return `${slug || "noroshi"}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 書き直しでも残す、こちらで作らないタグ（Zap の分け方・クライアントなど） */
const OWN_TAGS = new Set(["d", "title", "summary", "image", "published_at", "t", "alt"]);

/**
 * 記事を下書き（kind 30024）として置く、または公開（kind 30023）する。base は書き直すもとの版（下書きか公開したもの）。
 * 公開するときは、同じ d の下書きを取り消す（下書きの一覧に残らないように）
 */
export async function saveArticle(input: ArticleInput, mode: "draft" | "publish", base?: NDKEvent | null): Promise<NDKEvent> {
  const me = ndk.signer?.pubkey;
  if (!me) throw new Error(t("署名方式でログインすると使えます"));
  if (base && base.pubkey !== me) throw new Error(t("自分の記事だけ書き直せます"));
  const title = input.title.trim().slice(0, MAX_TITLE);
  const content = input.content.replace(/\r\n?/g, "\n");
  if (!title) throw new Error(t("題を入れてください"));
  if (mode === "publish" && !content.trim()) throw new Error(t("本文を書いてください"));
  if (content.length > MAX_BODY) throw new Error(t("本文が長すぎます（{n} 文字まで）", { n: MAX_BODY.toLocaleString("ja-JP") }));
  const d = input.d ?? base?.tagValue("d") ?? newD(title);
  const kind = mode === "draft" ? ARTICLE_DRAFT_KIND : ARTICLE_KIND;
  const now = Math.floor(Date.now() / 1000);
  // はじめて公開した時刻は、書き直しても変えない（公開していたものの書き直しのとき）
  const firstPublished = base?.kind === ARTICLE_KIND ? Number(base.tagValue("published_at")) || base.created_at : undefined;
  const tags: string[][] = [["d", d], ["title", title]];
  if (input.summary.trim()) tags.push(["summary", input.summary.trim().slice(0, MAX_SUMMARY)]);
  if (input.image && isMediaUrl(input.image.trim())) tags.push(["image", input.image.trim()]);
  if (mode === "publish") tags.push(["published_at", String(firstPublished ?? now)]);
  for (const t of input.hashtags.slice(0, MAX_TAGS)) tags.push(["t", t]);
  tags.push(["alt", t("長い記事：{title}", { title })]);
  for (const t of base?.tags ?? []) if (!OWN_TAGS.has(t[0])) tags.push([...t]);
  const ev = new NDKEvent(ndk, { kind, content, tags, pubkey: me });
  // 同じ種類の前の版より新しい時刻にする（同じ秒に書き直しても置き換わるように）
  await signAndPublishReplaceable(ev, base?.kind === kind ? (base.created_at ?? 0) + 1 : 0);
  if (mode === "publish") {
    // 同じ d の下書きを取り消す（なくても困らない）
    const draft = new NDKEvent(ndk, {
      kind: 5 as NDKKind,
      content: "",
      tags: [
        ["a", `${ARTICLE_DRAFT_KIND}:${me}:${d}`],
        ["k", String(ARTICLE_DRAFT_KIND)],
      ],
      pubkey: me,
    });
    void signEvent(draft)
      .then(() => publishFast(draft))
      .catch(() => undefined);
  }
  return ev;
}

/** 記事・下書きを取り消す（NIP-09。リレーによっては消えないこともある） */
export const deleteArticle = (event: NDKEvent) => cancelAddressable(event);

const newestFirst = (a: NDKEvent, b: NDKEvent) => (parseArticle(b)?.publishedAt ?? 0) - (parseArticle(a)?.publishedAt ?? 0);

/** 人たちの公開した記事（新しい順。座標ごとにいちばん新しい版、取り消したものは除く） */
export function useArticles(authors: string[], live = false): { events: NDKEvent[]; loading: boolean } {
  const key = authors.slice(0, 500).join(",");
  const filters = useMemo<NDKFilter[] | null>(
    () => (key ? [{ kinds: [ARTICLE_KIND], authors: key.split(","), limit: 100 }] : null),
    [key],
  );
  const { events, loading } = useAddressables(filters, `articles:${key}`, live);
  const shown = useWithoutCancelled(events);
  return { events: useMemo(() => [...shown].sort(newestFirst), [shown]), loading };
}

/** 自分の記事と下書き（書き直したらすぐ出るよう、開いているあいだ聞き続ける） */
export function useMyArticles(me: string | null): { published: NDKEvent[]; drafts: NDKEvent[]; loading: boolean } {
  const filters = useMemo<NDKFilter[] | null>(() => (me ? [{ kinds: [ARTICLE_KIND, ARTICLE_DRAFT_KIND], authors: [me], limit: 200 }] : null), [me]);
  const { events, loading } = useAddressables(filters, `my-articles:${me ?? ""}`, true);
  const shown = useWithoutCancelled(events);
  return useMemo(() => {
    const published = shown.filter((e) => e.kind === ARTICLE_KIND).sort(newestFirst);
    // 公開した記事より古い、同じ d の下書きは、公開したときの残り（取り消しが届く前）。下書きの一覧に出さない
    const drafts = shown
      .filter((e) => e.kind === ARTICLE_DRAFT_KIND && !published.some((p) => p.tagValue("d") === e.tagValue("d") && (p.created_at ?? 0) >= (e.created_at ?? 0)))
      .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
    return { published, drafts, loading };
  }, [shown, loading]);
}

/** 書きかけの新しい記事を端末に置くところ（app/article-new.tsx。ログアウトで forgetAccount が消す） */
export const articleDraftKey = (me: string) => `noroshi.articleDraft.${me}`;
