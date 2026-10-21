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

async function load(url: string): Promise<LinkPreview | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: "text/html" } });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.includes("html")) return null;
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
