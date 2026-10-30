import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";
import { View } from "react-native";
import { NoteContent } from "@/components/note/NoteContent";
import { firstYouTubeLink } from "@/lib/youtube";
import { YouTubeEmbed } from "./YouTubeEmbed";

export function GroupMessageContent({ event, onTimecode }: {
  event: NDKEvent;
  onTimecode?: (seconds: number, url: string) => void;
}) {
  const link = useMemo(() => firstYouTubeLink(event.content), [event.content]);
  // Avoid an automatic OGP request for this URL before the user opts into YouTube.
  // The signed event is never mutated. Other client instances still see the original URL.
  const display = useMemo(() => ({
    content: link ? event.content.split(link.raw).join("").trim() : event.content,
    tags: event.tags,
  }), [event.content, event.tags, link]);
  return (
    <View className="gap-[8px]">
      {display.content || event.tags.some((t) => t[0] === "imeta") ? <NoteContent event={display} size="sm" onVideoTimecode={onTimecode} /> : null}
      {link ? <YouTubeEmbed key={link.video.url} video={link.video} /> : null}
    </View>
  );
}
