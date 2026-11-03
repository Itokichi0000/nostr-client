// リンクのプレビュー（OGP）。ページの <meta property="og:…"> を読む。
// 同じ URL は 1 回だけ取りに行き、結果（取れなかったことも）を覚えておく
import { desktop } from "./desktop";
import { onMemoryPressure } from "./memoryTrim";
import { isPrivateHost } from "./relayUrl";
import { fetchNoRedirect, readTextUpTo } from "./safeFetch";
import { parseUrl, resolveUrl } from "./urlParts";
import { NSITE_GATEWAY } from "@/nostr/nsite";

export type LinkPreview = { title?: string; description?: string; image?: string; site?: string };

const cache = new Map<string, Promise<LinkPreview | null>>();
const MAX_BYTES = 300_000;
/** 覚えておくページの数（古いものから忘れる。長く使っても増え続けないように） */
const MAX_CACHED = 500;

onMemoryPressure((level) => {
  if (level === "hard") cache.clear();
});

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)));
}

/** <head> のうち読む長さと、1 つの <meta> の長さの上限 */
const HEAD_MAX = 64 * 1024;
const TAG_MAX = 4096;
const META_MAX = 300;
/** 属性（name="…" / name='…' / name=…）。値は "…" と '…' を分けて読む（「Don't」の ' で切れないように） */
const ATTR = /([a-zA-Z_:][-a-zA-Z0-9_:.]{0,63})\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

/**
 * ページの <head> の <meta property|name=… content=…> を読む。
 * 正規表現でページ全体をなめると、細工したページ（<meta が何万も続くなど）で何十秒も止まるので、
 * <meta から > までを indexOf で切り出し、その短い中だけを読む（長さに比例する時間で終わる）
 */
export function readMeta(html: string): Map<string, string> {
  const lower = html.slice(0, HEAD_MAX).toLowerCase();
  const end = lower.indexOf("</head");
  const limit = end >= 0 ? end : lower.length;
  const out = new Map<string, string>();
  let i = 0;
  for (let n = 0; n < META_MAX; n++) {
    const start = lower.indexOf("<meta", i);
    if (start < 0 || start >= limit) break;
    const close = lower.indexOf(">", start);
    if (close < 0) break;
    i = close + 1;
    if (close - start > TAG_MAX) continue;
    let key: string | undefined;
    let content: string | undefined;
    for (const m of html.slice(start + 5, close).matchAll(ATTR)) {
      const name = m[1].toLowerCase();
      const value = m[2] ?? m[3] ?? m[4] ?? "";
      if (name === "property" || name === "name") key ??= value.toLowerCase();
      else if (name === "content") content = value;
    }
    if (key && content?.trim() && !out.has(key)) out.set(key, decodeEntities(content.trim()));
  }
  return out;
}

/** <title>…</title>（indexOf で探す） */
export function readTitle(html: string): string | undefined {
  const lower = html.slice(0, HEAD_MAX).toLowerCase();
  const open = lower.indexOf("<title");
  if (open < 0) return undefined;
  const from = lower.indexOf(">", open);
  const to = from < 0 ? -1 : lower.indexOf("</title", from);
  if (to < 0) return undefined;
  const text = html.slice(from + 1, to).trim();
  return text ? text.slice(0, 500) : undefined;
}

function meta(tags: Map<string, string>, keys: string[]): string | undefined {
  for (const key of keys) {
    const v = tags.get(key);
    if (v) return v;
  }
  return undefined;
}

/** 取りに行ってよい URL か：https だけ。IP そのもの・localhost・家の中のアドレスには行かない */
export function isPublicHttpsUrl(url: string): boolean {
  const u = parseUrl(url);
  if (!u || u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (isPrivateHost(host)) return false;
  // IPv4 / IPv6 のアドレスそのもの
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[") || host.includes(":")) return false;
  return host.includes(".");
}

/** これより大きいページは読まない（Content-Length でわかるとき） */
const MAX_CONTENT_LENGTH = 2_000_000;

/**
 * ページの先頭の HTML。Mac アプリで nsite（ゲートウェイ）のページを読むときは、アプリの本体に頼む
 * （画面から読むと、ゲートウェイが CORS を許していないので読めず、Web の一覧の題・表紙が出なかった）
 */
async function readHtml(url: string, signal: AbortSignal): Promise<string | null> {
  const viaDesktop = desktop()?.siteHead;
  if (viaDesktop && (parseUrl(url)?.hostname ?? "").endsWith(`.${NSITE_GATEWAY}`)) {
    const html = await viaDesktop(url).catch(() => null);
    return typeof html === "string" ? html.slice(0, MAX_BYTES) : null;
  }
  // 先頭だけでよい（応じないサーバーもあるので、Content-Length でも確かめる）
  // 転送（redirect）は受けない（公開の URL から、家の中の機械に向けられないように）
  const res = await fetchNoRedirect(url, { signal, headers: { Accept: "text/html", Range: `bytes=0-${MAX_BYTES - 1}` } });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.includes("html")) return null;
  if (Number(res.headers.get("content-length") ?? 0) > MAX_CONTENT_LENGTH) return null;
  // 大きさを書かない返事も、先頭の MAX_BYTES だけ読んでやめる（ブラウザ・Mac アプリ。iPhone は 6 秒の時間切れまで）
  return (await readTextUpTo(res, MAX_BYTES)).text;
}

async function load(url: string): Promise<LinkPreview | null> {
  if (!isPublicHttpsUrl(url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const html = await readHtml(url, controller.signal);
    if (html === null) return null;
    const tags = readMeta(html);
    const title = meta(tags, ["og:title", "twitter:title"]) ?? readTitle(html);
    if (!title) return null;
    let image = meta(tags, ["og:image", "og:image:url", "twitter:image"]);
    if (image && !/^https?:\/\//.test(image)) image = resolveUrl(image, url) ?? undefined;
    if (image && !/^https:\/\//.test(image)) image = undefined;
    return {
      title: decodeEntities(title),
      description: meta(tags, ["og:description", "description", "twitter:description"]),
      image,
      site: meta(tags, ["og:site_name"]),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function fetchPreview(url: string): Promise<LinkPreview | null> {
  let p = cache.get(url);
  if (!p) {
    p = load(url);
    cache.set(url, p);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
  }
  return p;
}

/** 画面に出てからこれだけ待ってから取りに行く（速くスクロールして通り過ぎた投稿の分は取らない） */
const PREVIEW_DELAY_MS = 400;
/** 同時に取りに行く数（スクロール中に何十ものページを一度に読みに行って、通信と CPU を食わないように） */
const PREVIEW_CONCURRENCY = 2;
let inFlight = 0;
const waiting: (() => void)[] = [];

function next() {
  while (inFlight < PREVIEW_CONCURRENCY && waiting.length > 0) waiting.shift()!();
}

/**
 * 投稿が画面に出ているあいだだけプレビューを取りに行く。返す関数で取りやめる（画面から消えたとき）。
 * 覚えているものはすぐ返す
 */
export function watchPreview(url: string, onResult: (p: LinkPreview | null) => void): () => void {
  let alive = true;
  const cached = cache.get(url);
  if (cached) {
    cached.then((p) => alive && onResult(p));
    return () => {
      alive = false;
    };
  }
  let started = false;
  const run = () => {
    if (!alive) return next();
    started = true;
    inFlight += 1;
    fetchPreview(url)
      .then((p) => alive && onResult(p))
      .finally(() => {
        inFlight -= 1;
        next();
      });
  };
  const timer = setTimeout(() => {
    waiting.push(run);
    next();
  }, PREVIEW_DELAY_MS);
  return () => {
    alive = false;
    clearTimeout(timer);
    if (!started) {
      const i = waiting.indexOf(run);
      if (i >= 0) waiting.splice(i, 1);
    }
  };
}
