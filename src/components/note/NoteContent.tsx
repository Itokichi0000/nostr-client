import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo } from "react";
import { Linking, View } from "react-native";

import { parseContent, type Segment } from "@/lib/content";
import { displayName } from "@/lib/format";
import { Txt } from "../Txt";
import { NoteImage } from "./NoteImage";

function Mention({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <Txt tone="encre" onPress={() => router.push(`/user/${pubkey}`)} className="text-[14px]">
      @{displayName(profile, pubkey)}
    </Txt>
  );
}

function Inline({ seg }: { seg: Exclude<Segment, { type: "image" }> }) {
  switch (seg.type) {
    case "text":
      return seg.text;
    case "link":
      return (
        <Txt tone="encre" onPress={() => Linking.openURL(seg.url)} className="text-[14px]">
          {seg.url.replace(/^https?:\/\//, "")}
        </Txt>
      );
    case "mention":
      return <Mention pubkey={seg.pubkey} />;
    case "note":
      return (
        <Txt tone="encre" onPress={() => router.push(`/thread/${seg.id}`)} className="text-[14px]">
          [引用 {seg.id.slice(0, 8)}]
        </Txt>
      );
    case "hashtag":
      return (
        <Txt tone="dim" className="text-[14px]">
          #{seg.tag}
        </Txt>
      );
  }
}

/** 投稿本文。文字のかたまりと画像を順に並べる */
export function NoteContent({ content, numberOfLines }: { content: string; numberOfLines?: number }) {
  const segments = useMemo(() => parseContent(content), [content]);

  // 文字の並びを、画像をはさむところで段落に分ける
  const blocks: (Segment[] | Extract<Segment, { type: "image" }>)[] = [];
  for (const seg of segments) {
    if (seg.type === "image") blocks.push(seg);
    else {
      const last = blocks[blocks.length - 1];
      if (Array.isArray(last)) last.push(seg);
      else blocks.push([seg]);
    }
  }

  return (
    <View className="gap-[6px]">
      {blocks.map((block, i) =>
        Array.isArray(block) ? (
          <Txt key={i} className="text-[14px] leading-[23px]" numberOfLines={numberOfLines}>
            {block.map((seg, j) => (
              <Inline key={j} seg={seg as Exclude<Segment, { type: "image" }>} />
            ))}
          </Txt>
        ) : (
          <NoteImage key={i} url={block.url} />
        ),
      )}
    </View>
  );
}
