// フォローパック（kind 39089）と人物リスト（kind 30000）を、おすすめの人のまとめとして読む
import type { NDKEvent } from "@nostr-dev-kit/ndk";

export type Pack = { event: NDKEvent; title: string; description: string; image?: string; people: string[] };

export function parsePack(e: NDKEvent): Pack {
  const image = e.tagValue("image");
  return {
    event: e,
    title: (e.tagValue("title") || e.tagValue("name") || e.tagValue("d") || "フォローパック").slice(0, 80),
    description: (e.tagValue("description") ?? e.tagValue("summary") ?? "").slice(0, 400),
    image: image && /^https:\/\//.test(image) ? image : undefined,
    people: [...new Set(e.tags.filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]))],
  };
}

