// 画像が読めなかったときに試す、予備の URL。投稿の imeta の fallback（NIP-92）と、中身のハッシュ（x）があれば
// 自分の Blossom サーバーの一覧（kind 10063）の /<ハッシュ>。サーバーが止まった・消した画像でも、ほかに置いてあれば出せる
// （Amethyst も同じ順に試す：FallbackUrlState.kt・BlossomUriOpener.kt）
import { useMemo, useState } from "react";

import { useMyBlossomServers } from "@/nostr/blossomList";
import type { ImageMeta } from "./content";
import { isMediaUrl } from "./mediaUrl";
import { onMemoryPressure } from "./memoryTrim";

/** 試す URL の数の上限（元の URL を含む） */
const MAX_CANDIDATES = 6;

/** Blossom のハッシュ：imeta の x、なければ URL の最後が「64 桁の 16 進数（.拡張子）」の形（Blossom の URL）ならそれ */
function blossomHash(url: string, meta?: ImageMeta): string | undefined {
  if (meta?.x) return meta.x;
  const last = url.split(/[?#]/)[0].split("/").pop() ?? "";
  const m = last.match(/^([0-9a-f]{64})(?:\.[a-z0-9]{1,5})?$/i);
  return m ? m[1].toLowerCase() : undefined;
}

/** 拡張子（.png など。サーバーが種類を決めるのに使う。なければ付けない） */
function extOf(url: string): string {
  const last = url.split(/[?#]/)[0].split("/").pop() ?? "";
  const m = last.match(/\.([a-z0-9]{1,5})$/i);
  return m ? `.${m[1].toLowerCase()}` : "";
}

/** 試す順の URL（元の URL → fallback → 自分の Blossom サーバー（servers）） */
export function imageCandidates(url: string, meta: ImageMeta | undefined, servers: string[]): string[] {
  // 元の URL も他人が書いたもの。https でない（家の中の機械を指す http:// など）ものは読まない
  const out = isMediaUrl(url) ? [url] : [];
  const add = (u: string) => {
    if (out.length < MAX_CANDIDATES && isMediaUrl(u) && !out.includes(u)) out.push(u);
  };
  for (const f of meta?.fallback ?? []) add(f);
  const x = blossomHash(url, meta);
  if (x) for (const server of servers) add(`${server}/${x}${extOf(url)}`);
  return out;
}

/** 読めた予備の URL（元の URL → 読めたもの）と、読めなかった URL。一覧の行が使い回されても、同じ順に試し直さない */
const working = new Map<string, string>();
const dead = new Set<string>();
const MAX_REMEMBERED = 500;

function remember<T>(set: Set<T>, v: T) {
  set.delete(v);
  set.add(v);
  if (set.size > MAX_REMEMBERED) set.delete(set.values().next().value as T);
}

onMemoryPressure((level) => {
  if (level !== "hard") return;
  working.clear();
  dead.clear();
});

/** 前に読めた URL（全画面で開くときなど。なければ元の URL） */
export function bestImageUrl(url: string): string {
  return working.get(url) ?? url;
}

/**
 * いま読む URL と、読めなかったときに次へ進む関数。uri が null なら、どれも読めなかった。
 * 読めたら onLoad を呼ぶ（その URL を覚える）
 */
export function useImageCandidates(url: string, meta?: ImageMeta) {
  // 自分の Blossom サーバーの一覧は、あとから届くことがある（届いたら候補に足す。どれも読めなかったあとでも、足したものを試す）
  const servers = useMyBlossomServers();
  const candidates = useMemo(() => imageCandidates(url, meta, servers), [url, meta, servers]);
  const [index, setIndex] = useState(() => {
    const known = working.get(url);
    if (known && candidates.includes(known)) return candidates.indexOf(known);
    const first = candidates.findIndex((c) => !dead.has(c));
    return first < 0 ? candidates.length : first;
  });
  const uri = index < candidates.length ? candidates[index] : null;
  return {
    uri,
    /** 予備の URL を使っているか */
    usingFallback: index > 0 && uri !== null,
    onError: () => {
      if (uri) remember(dead, uri);
      setIndex((i) => {
        let next = i + 1;
        while (next < candidates.length && dead.has(candidates[next])) next++;
        return next;
      });
    },
    onLoad: () => {
      if (!uri) return;
      dead.delete(uri);
      if (uri !== url) {
        working.delete(url);
        working.set(url, uri);
        if (working.size > MAX_REMEMBERED) working.delete(working.keys().next().value as string);
      }
    },
  };
}
