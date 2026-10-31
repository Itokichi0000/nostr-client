// 投稿本文を表示用のかたまりに分けた結果を、投稿の id ごとに覚えておく（新しく使ったものから 500 件）。
// 一覧（FlashList）は行を使い回すので、同じ投稿の行が描かれ直すたびに、本文の解析（nostr: の読み解き・行数の見積もり）を
// やり直していた（Amethyst も、解析した本文を 500 件覚えている：CachedRichTextParser.kt）
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { parseContent, toBlocks, truncateBlocks, type Block, type ImageMeta } from "./content";
import { onMemoryPressure } from "./memoryTrim";

const MAX = 500;

type Entry = { content: string; tags: string[][]; tagsText?: string; blocks: Block[]; cut?: { blocks: Block[]; truncated: boolean } };
const entries = new Map<string, Entry>();

/** 本文と tags（id のないもの（見本の投稿など）は覚えずに、そのつど分ける） */
type Body = Pick<NDKEvent, "content" | "tags"> & { id?: string };

/**
 * 同じ id でも中身が違えば（本物の id のまま中身を差し替えた偽物など）使わない。
 * 同じイベントの写しなら tags は同じ配列なので、比べるのは速い
 */
function sameBody(entry: Entry, e: Body): boolean {
  if (entry.content !== e.content) return false;
  if (entry.tags === e.tags) return true;
  entry.tagsText ??= JSON.stringify(entry.tags);
  return entry.tagsText === JSON.stringify(e.tags);
}

function entryOf(e: Body): Entry | null {
  if (!e.id) return null;
  const hit = entries.get(e.id);
  if (hit && sameBody(hit, e)) {
    // 使ったものを新しい側へ
    entries.delete(e.id);
    entries.set(e.id, hit);
    return hit;
  }
  const entry: Entry = { content: e.content, tags: e.tags, blocks: toBlocks(parseContent(e.content, e.tags)) };
  entries.set(e.id, entry);
  if (entries.size > MAX) entries.delete(entries.keys().next().value as string);
  return entry;
}

/** 本文のかたまり（同じ投稿なら、前に分けたものをそのまま返す。中身を書き換えないこと） */
export function blocksOf(e: Body): Block[] {
  return entryOf(e)?.blocks ?? toBlocks(parseContent(e.content, e.tags));
}

/** 長い本文を一覧で短くしたもの（ふつうの長さのとき） */
export function truncatedOf(e: Body): { blocks: Block[]; truncated: boolean } {
  const entry = entryOf(e);
  if (!entry) return truncateBlocks(blocksOf(e));
  entry.cut ??= truncateBlocks(entry.blocks);
  return entry.cut;
}

/** 本文の画像（先に読んでおくため） */
export function imagesOf(e: Body): { url: string; meta?: ImageMeta }[] {
  const out: { url: string; meta?: ImageMeta }[] = [];
  for (const b of blocksOf(e)) if (b.type === "images") out.push(...b.images);
  return out;
}

/** メモリが足りないとき：覚えているものを減らす */
export function trimParsed(to = 0) {
  while (entries.size > to) entries.delete(entries.keys().next().value as string);
}
onMemoryPressure((level) => trimParsed(level === "hard" ? 50 : 250));
