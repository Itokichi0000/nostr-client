import { NDKKind, nip19 } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { DashedLine } from "@/components/DashedLine";
import { Gallery } from "@/components/note/Gallery";
import { Inline } from "@/components/note/NoteContent";
import { NoteActions, useHandle } from "@/components/note/NoteRow";
import { ScreenFrame } from "@/components/ScreenFrame";
import { BodyText, Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { isHttpUrl, openUrl } from "@/lib/openUrl";
import { parseContent } from "@/lib/content";
import { displayName, fullTime } from "@/lib/format";
import { parseInline, parseMarkdown, type MdBlock } from "@/lib/markdown";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { useFetchEvent } from "@/nostr/eventCache";
import { watchStats } from "@/nostr/stats";
import { useTheme } from "@/theme/ThemeProvider";

type Tags = string[][];

/** nostr: の参照や URL を開く（記事の中のリンク用） */
function openRef(url: string) {
  const bare = url.replace(/^nostr:/i, "");
  if (/^(npub1|nprofile1|note1|nevent1|naddr1)/i.test(bare)) {
    try {
      const d = nip19.decode(bare);
      if (d.type === "npub") return router.push(`/user/${d.data}`);
      if (d.type === "nprofile") return router.push(`/user/${d.data.pubkey}`);
      if (d.type === "note") return router.push(`/thread/${d.data}`);
      if (d.type === "nevent") return router.push(`/thread/${d.data.id}`);
      if (d.type === "naddr" && d.data.kind === NDKKind.Article) return router.push(`/article/${bare}`);
      return openUrl(`https://njump.me/${bare}`);
    } catch {
      return;
    }
  }
  openUrl(url);
}

/** 文中の Markdown（リンク・太字・コード）と、Nostr の参照・URL・ハッシュタグ・絵文字をまとめて並べる */
function RichText({ text, tags }: { text: string; tags: Tags }) {
  const { colors } = useTheme();
  return (
    <>
      {parseInline(text).map((part, i) => {
        switch (part.type) {
          case "link":
            return (
              <Txt key={i} inherit tone="accent" onPress={() => openRef(part.url)}>
                {part.text}
              </Txt>
            );
          case "bold":
            return (
              <Txt key={i} inherit tone="accent">
                {part.text}
              </Txt>
            );
          case "code":
            return (
              <Txt key={i} inherit style={{ backgroundColor: colors.chip }}>
                {` ${part.text} `}
              </Txt>
            );
          case "text":
            return parseContent(part.text, tags).map((seg, j) => {
              const key = `${i}-${j}`;
              switch (seg.type) {
                case "text":
                case "link":
                case "mention":
                case "hashtag":
                case "emoji":
                  return <Inline key={key} seg={seg} />;
                case "image":
                case "video":
                  return <Inline key={key} seg={{ type: "link", url: seg.url }} />;
                case "note":
                case "address":
                  return (
                    <Txt key={key} inherit tone="accent" onPress={() => openRef(seg.raw)}>
                      {seg.type === "note" ? "[投稿]" : "[記事]"}
                    </Txt>
                  );
                case "invoice":
                  return `${seg.pr.slice(0, 16)}…`;
              }
            });
        }
      })}
    </>
  );
}

function BlockView({ block, tags }: { block: MdBlock; tags: Tags }) {
  const { colors } = useTheme();
  switch (block.type) {
    case "heading": {
      const size =
        block.level === 1
          ? "text-[22px] leading-[30px]"
          : block.level === 2
            ? "text-[19px] leading-[27px]"
            : "text-[16px] leading-[24px]";
      return (
        <View className="gap-[4px] pt-[10px]">
          <Txt tone="accent" className={size}>
            <RichText text={block.text} tags={tags} />
          </Txt>
          {block.level <= 2 ? <DashedLine /> : null}
        </View>
      );
    }
    case "para":
      return (
        <BodyText selectable>
          <RichText text={block.text} tags={tags} />
        </BodyText>
      );
    case "quote":
      return (
        <View className="border-l-[3px] border-line pl-[10px]">
          <BodyText selectable tone="sub">
            <RichText text={block.text} tags={tags} />
          </BodyText>
        </View>
      );
    case "list":
      return (
        <View className="gap-[4px]">
          {block.items.map((item, i) => (
            <View key={i} className="flex-row gap-[8px]">
              <Txt tone="accent" className="text-[14px] leading-[24px]">
                {block.ordered ? `${i + 1}.` : "■"}
              </Txt>
              <BodyText selectable className="flex-1">
                <RichText text={item} tags={tags} />
              </BodyText>
            </View>
          ))}
        </View>
      );
    case "code":
      return (
        <ScrollView scrollsToTop={false} horizontal className="rounded-[12px]" style={{ backgroundColor: colors.chip }}>
          <Txt selectable className="p-[10px] text-[12px] leading-[18px]">
            {block.text}
          </Txt>
        </ScrollView>
      );
    case "image":
      return <Gallery images={[{ url: block.url, meta: block.alt ? { alt: block.alt } : undefined }]} />;
    case "hr":
      return <DashedLine />;
  }
}

/** 長文記事（NIP-23 kind 30023）を読む画面。本文は簡単な Markdown として表示する */
export default function ArticleScreen() {
  const { naddr = "" } = useLocalSearchParams<{ naddr: string }>();
  const event = useFetchEvent(naddr);
  const pubkey = event?.pubkey;
  const profile = useProfileValue(pubkey);
  const handle = useHandle(profile, pubkey ?? "");
  const blocks = useMemo(() => (event ? parseMarkdown(event.content) : []), [event]);
  const me = useAccount((s) => s.pubkey);
  // いいね・リポスト・Zap の数と、自分が反応済みか
  const eventId = event?.id;
  useEffect(() => {
    if (eventId) watchStats([eventId], me);
  }, [eventId, me]);

  const title = event?.tagValue("title") || "untitled";
  const imageTag = event?.tagValue("image");
  const image = isHttpUrl(imageTag) ? imageTag : undefined;
  const summary = event?.tagValue("summary");
  const published = Number(event?.tagValue("published_at")) || event?.created_at;
  const tags = event?.tags ?? [];
  const hashtags = tags.filter((t) => t[0] === "t" && t[1]).map((t) => t[1]);

  return (
    <ScreenFrame>
      <Window title="記事" onClose={goBack}>
        {event === undefined ? (
          <Txt tone="sub" className="p-[12px] text-[12px]">
            読み込み中…
          </Txt>
        ) : event === null ? (
          <Txt tone="sub" className="p-[12px] text-[12px]">
            記事が見つかりませんでした
          </Txt>
        ) : (
          <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
            {image ? (
              <Image source={{ uri: image }} style={{ width: "100%", aspectRatio: 2 }} contentFit="cover" />
            ) : null}
            <View className="gap-[10px] p-[12px]">
              <Txt className="text-[24px] leading-[32px]">{title}</Txt>
              {summary ? (
                <Txt tone="sub" className="text-[13px] leading-[21px]">
                  {summary}
                </Txt>
              ) : null}
              {pubkey ? (
                <Pressable
                  accessibilityRole="link"
                  onPress={() => router.push(`/user/${pubkey}`)}
                  className="flex-row items-center gap-[10px]"
                >
                  <Avatar pubkey={pubkey} size={36} />
                  <View className="flex-1">
                    <Txt tone="accent" className="text-[14px]" numberOfLines={1}>
                      {displayName(profile, pubkey)}
                    </Txt>
                    <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
                      {handle} · {fullTime(published)}
                    </Txt>
                  </View>
                </Pressable>
              ) : null}
              {hashtags.length > 0 ? (
                <View className="flex-row flex-wrap gap-[6px]">
                  {hashtags.map((t) => (
                    <Txt
                      key={t}
                      tone="accent"
                      onPress={() => router.push(`/tag/${encodeURIComponent(t)}`)}
                      className="border border-line px-[6px] text-[12px]"
                    >
                      #{t}
                    </Txt>
                  ))}
                </View>
              ) : null}
            </View>
            <DashedLine />
            <View className="gap-[14px] p-[12px]">
              {blocks.map((b, i) => (
                <BlockView key={i} block={b} tags={tags} />
              ))}
            </View>
            <DashedLine />
            <View className="px-[12px] py-[10px]">
              <NoteActions event={event} name={displayName(profile, event.pubkey)} />
            </View>
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
