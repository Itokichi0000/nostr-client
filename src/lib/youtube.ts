// Original implementation. Pattern inspiration: noStrudel's opt-in, no-cookie embeds.
// URL は parseUrl（urlParts.ts）で読む。iPhone・Android の new URL・URLSearchParams はブラウザと違い、
// パスやクエリを正しく読めない（npm run check:native が src の new URL を止める。CLAUDE.md 10-51 章）
import { parseUrl } from "./urlParts";

export type YouTubeVideo = { id: string; startSeconds: number; url: string; embedUrl: string };
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const LONG_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);

function seconds(value: string | null): number {
  if (!value || value.length > 20) return 0;
  if (/^\d+$/.test(value)) return Math.min(86400, Number(value));
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!m || !m.slice(1).some(Boolean)) return 0;
  return Math.min(86400, Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0));
}

/** 「?a=1&b=2」「#t=30」のような並びから、名前の合う最初の値を読む（読めなければ null） */
function param(list: string, key: string): string | null {
  for (const pair of list.replace(/^[?#]/, "").split("&")) {
    const eq = pair.indexOf("=");
    const name = eq >= 0 ? pair.slice(0, eq) : pair;
    if (name !== key) continue;
    try {
      return decodeURIComponent((eq >= 0 ? pair.slice(eq + 1) : "").replace(/\+/g, " "));
    } catch {
      return null;
    }
  }
  return null;
}

export function parseYouTubeUrl(input: string): YouTubeVideo | null {
  if (input.length > 2048) return null;
  const u = parseUrl(input);
  if (!u) return null;
  if (!["https:", "http:"].includes(u.protocol) || u.username || u.password || u.port) return null;
  const host = u.hostname;
  let id: string | null = null;
  if (host === "youtu.be") id = /^\/([A-Za-z0-9_-]{11})\/?$/.exec(u.pathname)?.[1] ?? null;
  else if (LONG_HOSTS.has(host)) {
    if (u.pathname === "/watch") id = param(u.search, "v");
    else id = /^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})\/?$/.exec(u.pathname)?.[1] ?? null;
  }
  if (!id || !VIDEO_ID.test(id)) return null;
  const startSeconds = seconds(param(u.search, "t") ?? param(u.search, "start") ?? param(u.hash, "t"));
  const url = `https://www.youtube.com/watch?v=${id}${startSeconds ? `&t=${startSeconds}s` : ""}`;
  const embedUrl = `https://www.youtube-nocookie.com/embed/${id}?playsinline=1&autoplay=0${startSeconds ? `&start=${startSeconds}` : ""}`;
  return { id, startSeconds, url, embedUrl };
}

const TRAILING = ")]}>.,!?。、";

// Extract one video. Other links and the original signed event remain untouched.
export function firstYouTubeLink(text: string): { raw: string; video: YouTubeVideo } | null {
  // URL の長さに上限を付け、末尾の記号はループで落とす（「https://a.....x」のような長い文で、正規表現が遅くなっていた）
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]{1,2048}/g)) {
    let raw = match[0];
    while (raw && TRAILING.includes(raw[raw.length - 1])) raw = raw.slice(0, -1);
    const video = parseYouTubeUrl(raw);
    if (video) return { raw, video };
  }
  return null;
}
