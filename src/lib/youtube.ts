// Original implementation. Pattern inspiration: noStrudel's opt-in, no-cookie embeds.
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

export function parseYouTubeUrl(input: string): YouTubeVideo | null {
  if (input.length > 2048) return null;
  try {
    const u = new URL(input.trim());
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password || u.port) return null;
    const host = u.hostname.toLowerCase();
    let id: string | null = null;
    if (host === "youtu.be") id = /^\/([A-Za-z0-9_-]{11})\/?$/.exec(u.pathname)?.[1] ?? null;
    else if (LONG_HOSTS.has(host)) {
      if (u.pathname === "/watch") id = u.searchParams.get("v");
      else id = /^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})\/?$/.exec(u.pathname)?.[1] ?? null;
    }
    if (!id || !VIDEO_ID.test(id)) return null;
    const hash = new URLSearchParams(u.hash.replace(/^#/, ""));
    const startSeconds = seconds(u.searchParams.get("t") ?? u.searchParams.get("start") ?? hash.get("t"));
    const url = `https://www.youtube.com/watch?v=${id}${startSeconds ? `&t=${startSeconds}s` : ""}`;
    const embedUrl = `https://www.youtube-nocookie.com/embed/${id}?playsinline=1&autoplay=0${startSeconds ? `&start=${startSeconds}` : ""}`;
    return { id, startSeconds, url, embedUrl };
  } catch {
    return null;
  }
}

// Extract one video. Other links and the original signed event remain untouched.
export function firstYouTubeLink(text: string): { raw: string; video: YouTubeVideo } | null {
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/g)) {
    const raw = match[0].replace(/[)\]}>.,!?。、]+$/u, "");
    const video = parseYouTubeUrl(raw);
    if (video) return { raw, video };
  }
  return null;
}
