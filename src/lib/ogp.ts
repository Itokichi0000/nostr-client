// リンクのプレビュー（OGP）。ページの <meta property="og:…"> を読む。
// 同じ URL は 1 回だけ取りに行き、結果（取れなかったことも）を覚えておく
export type LinkPreview = { title?: string; description?: string; image?: string; site?: string };

const cache = new Map<string, Promise<LinkPreview | null>>();
const MAX_BYTES = 300_000;

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)));
}

function meta(html: string, keys: string[]): string | undefined {
  for (const key of keys) {
    // 値は "…" と '…' を分けて読む（「Don't」の ' で切れないように）
    const value = `(?:"([^"]*)"|'([^']*)')`;
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=${value}|<meta[^>]+content=${value}[^>]*(?:property|name)=["']${key}["']`,
      "i",
    );
    const m = html.match(re);
    const v = m?.[1] ?? m?.[2] ?? m?.[3] ?? m?.[4];
    if (v?.trim()) return decodeEntities(v.trim());
  }
  return undefined;
}

/** 取りに行ってよい URL か：https だけ。IP そのもの・localhost・家の中のアドレスには行かない */
export function isPublicHttpsUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".localhost") || host.endsWith(".internal")) return false;
  // IPv4 / IPv6 のアドレスそのもの
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[") || host.includes(":")) return false;
  return host.includes(".");
}

/** これより大きいページは読まない（Content-Length でわかるとき） */
const MAX_CONTENT_LENGTH = 2_000_000;

async function load(url: string): Promise<LinkPreview | null> {
  if (!isPublicHttpsUrl(url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    // 先頭だけでよい（応じないサーバーもあるので、Content-Length でも確かめる）
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: "text/html", Range: `bytes=0-${MAX_BYTES - 1}` } });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.includes("html")) return null;
    if (Number(res.headers.get("content-length") ?? 0) > MAX_CONTENT_LENGTH) return null;
    const html = (await res.text()).slice(0, MAX_BYTES);
    const title = meta(html, ["og:title", "twitter:title"]) ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim();
    if (!title) return null;
    let image = meta(html, ["og:image", "og:image:url", "twitter:image"]);
    if (image && !/^https?:\/\//.test(image)) {
      try {
        image = new URL(image, url).toString();
      } catch {
        image = undefined;
      }
    }
    if (image && !/^https:\/\//.test(image)) image = undefined;
    return {
      title: decodeEntities(title),
      description: meta(html, ["og:description", "description", "twitter:description"]),
      image,
      site: meta(html, ["og:site_name"]),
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
