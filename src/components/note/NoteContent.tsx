import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useMemo, useState } from "react";
import { Image, Linking, Pressable, View } from "react-native";

import { contentWarning, parseContent, toBlocks, truncateBlocks, type Block, type InlineSegment } from "@/lib/content";
import { displayName, relativeTime, shortLink } from "@/lib/format";
import { useNow } from "@/lib/clock";
import { useNote } from "@/nostr/eventCache";
import { Avatar } from "../Avatar";
import { Icon } from "../icons/Icon";
import { BodyText, Txt } from "../Txt";
import { Gallery } from "./Gallery";

type TextSize = "sm" | "md" | "lg";

function Mention({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <Txt inherit tone="encre" onPress={() => router.push(`/user/${pubkey}`)}>
      @{displayName(profile, pubkey)}
    </Txt>
  );
}

function Inline({ seg }: { seg: InlineSegment }) {
  switch (seg.type) {
    case "text":
      return seg.text;
    case "link":
      return (
        <Txt inherit tone="encre" onPress={() => Linking.openURL(seg.url).catch(() => {})}>
          {shortLink(seg.url)}
        </Txt>
      );
    case "mention":
      return <Mention pubkey={seg.pubkey} />;
    case "hashtag":
      return (
        <Txt inherit tone="encre" onPress={() => router.push(`/tag/${encodeURIComponent(seg.tag)}`)}>
          #{seg.tag}
        </Txt>
      );
    case "emoji":
      return (
        <Image
          source={{ uri: seg.url }}
          style={{ width: 22, height: 22 }}
          resizeMode="contain"
          accessibilityLabel={`:${seg.shortcode}:`}
        />
      );
  }
}

/** 埋め込まれた投稿（nostr:nevent / note）。中の引用はさらに埋め込まず、リンクにする */
export function QuoteCard({ id, depth }: { id: string; depth: number }) {
  const note = useNote(id);
  const now = useNow();
  if (depth >= 1) {
    return (
      <Txt tone="encre" onPress={() => router.push(`/thread/${id}`)} className="text-[13px]">
        [引用 {id.slice(0, 8)}]
      </Txt>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="引用された投稿を開く"
      onPress={() => router.push(`/thread/${id}`)}
      className="gap-[6px] border-2 border-line px-[10px] py-[8px]"
    >
      {note ? (
        <>
          <QuoteAuthor pubkey={note.pubkey} createdAt={note.created_at} now={now} />
          <NoteContent event={note} depth={depth + 1} collapse />
        </>
      ) : (
        <View className="flex-row items-center gap-[6px]">
          <Icon name="quote" size={16} tone="dim" />
          <Txt tone="dim" className="text-[12px]">
            {note === null ? "引用元が見つかりません" : "引用を読み込み中…"}
          </Txt>
        </View>
      )}
    </Pressable>
  );
}

function QuoteAuthor({ pubkey, createdAt, now }: { pubkey: string; createdAt?: number; now: number }) {
  const profile = useProfileValue(pubkey);
  return (
    <View className="flex-row items-center gap-[6px]">
      <Avatar pubkey={pubkey} size={18} />
      <Txt tone="encre" className="shrink text-[13px]" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
      <Txt tone="dim" className="text-[11px]">
        · {relativeTime(createdAt, now)}
      </Txt>
    </View>
  );
}

/** 長文記事など（naddr）。タイトルだけ出して、ブラウザ（njump.me）で開く */
function AddressCard({ naddr }: { naddr: string }) {
  const event = useEvent(naddr);
  const title =
    event?.tagValue("title") || event?.tagValue("name") || (event === null ? "見つかりません" : "読み込み中…");
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => Linking.openURL(`https://njump.me/${naddr}`).catch(() => {})}
      className="flex-row items-center gap-[8px] border-2 border-line px-[10px] py-[8px]"
    >
      <Icon name="quote" size={16} tone="encre" />
      <View className="flex-1">
        <Txt className="text-[13px]" numberOfLines={2}>
          {title}
        </Txt>
        <Txt tone="dim" className="text-[11px]">
          記事 · njump.me で開く
        </Txt>
      </View>
      <Icon name="external" size={16} tone="dim" />
    </Pressable>
  );
}

function VideoCard({ url }: { url: string }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel="動画をブラウザで開く"
      onPress={() => Linking.openURL(url).catch(() => {})}
      className="flex-row items-center gap-[10px] border-2 border-line bg-grid px-[10px] py-[12px]"
    >
      <Icon name="play" size={24} tone="encre" />
      <View className="flex-1">
        <Txt className="text-[13px]">video</Txt>
        <Txt tone="dim" className="text-[11px]" numberOfLines={1}>
          {shortLink(url)}
        </Txt>
      </View>
      <Icon name="external" size={16} tone="dim" />
    </Pressable>
  );
}

function BlockView({
  block,
  depth,
  numberOfLines,
  selectable,
  size,
}: {
  block: Block;
  depth: number;
  numberOfLines?: number;
  selectable?: boolean;
  size: TextSize;
}) {
  switch (block.type) {
    case "text":
      return (
        <BodyText size={size} numberOfLines={numberOfLines} selectable={selectable}>
          {block.segments.map((seg, j) => (
            <Inline key={j} seg={seg} />
          ))}
        </BodyText>
      );
    case "images":
      return <Gallery images={block.images} />;
    case "video":
      return <VideoCard url={block.url} />;
    case "note":
      return <QuoteCard id={block.id} depth={depth} />;
    case "address":
      return <AddressCard naddr={block.naddr} />;
  }
}

type Props = {
  event: Pick<NDKEvent, "content" | "tags">;
  /** タイムラインでは長い投稿を折りたたむ */
  collapse?: boolean;
  /** 通知の一覧など、文を何行かだけ見せるとき（画像などのブロックは出さない） */
  numberOfLines?: number;
  /** 引用の入れ子の深さ */
  depth?: number;
  /** 文字を選んでコピーできるようにする（スレッドの主役の投稿だけ。一覧では長押しメニューと重なるため） */
  selectable?: boolean;
  /** 文字の大きさ（スレッドの主役は大きめ、引用・通知は小さめ） */
  size?: TextSize;
};

/** 投稿本文。文のかたまり・画像・動画・引用を順に並べる */
export const NoteContent = memo(function NoteContent({
  event,
  collapse,
  numberOfLines,
  depth = 0,
  selectable,
  size = depth > 0 ? "sm" : "md",
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const warning = useMemo(() => contentWarning(event.tags), [event.tags]);
  const [revealed, setRevealed] = useState(false);
  const all = useMemo(() => toBlocks(parseContent(event.content, event.tags)), [event.content, event.tags]);
  const { blocks, truncated } = useMemo(
    () => (collapse && !expanded ? truncateBlocks(all) : { blocks: all, truncated: false }),
    [all, collapse, expanded],
  );

  if (warning !== null && !revealed) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`閲覧注意${warning ? `：${warning}` : ""}。タップで表示`}
        onPress={() => setRevealed(true)}
        className="flex-row items-center gap-[8px] border-2 border-dashed border-braise px-[10px] py-[10px]"
      >
        <Icon name="eye-off" size={16} tone="braise" />
        <Txt tone="braise" className="flex-1 text-[12px]" numberOfLines={2}>
          閲覧注意{warning ? `：${warning}` : ""}
        </Txt>
        <Txt tone="encre" className="text-[12px]">
          表示する
        </Txt>
      </Pressable>
    );
  }

  const shown = numberOfLines !== undefined ? blocks.filter((b) => b.type === "text") : blocks;

  return (
    <View className="gap-[8px]">
      {shown.map((block, i) => (
        <BlockView
          key={i}
          block={block}
          depth={depth}
          numberOfLines={numberOfLines}
          selectable={selectable}
          size={size}
        />
      ))}
      {truncated ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setExpanded(true)}
          className="flex-row items-center gap-[4px] self-start"
        >
          <Icon name="chevron-down" size={16} tone="encre" />
          <Txt tone="encre" className="text-[12px]">
            続きを読む
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
});
