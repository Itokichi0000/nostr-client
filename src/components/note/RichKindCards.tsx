// （記事と予定のまとまりで作った。同じころ「通知と投稿」のまとまりが KindCards.tsx を作ったので、名前を分けた）
// 投稿（kind 1）でないものを、タイムライン・引用・スレッドでカードとして出す（NoteContent が呼ぶ）：
//   長い記事（NIP-23 kind 30023・下書き 30024）・ハイライト（NIP-84 kind 9802）・話題（NIP-7D kind 11）・イベントの予定（NIP-52 kind 31922 / 31923）
// 本文の文を描く部品（NoteContent の中身）は renderBody で受け取る（NoteContent と互いに読み込み合わないように）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { ArticleCard } from "@/components/article/ArticleCard";
import { Icon } from "@/components/icons/Icon";
import { BodyText, Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { openUrl } from "@/lib/openUrl";
import { hostLabel } from "@/lib/urlParts";
import { ARTICLE_DRAFT_KIND, ARTICLE_KIND } from "@/nostr/articles";
import { DATE_EVENT, parseCalendar, TIME_EVENT } from "@/nostr/calendar";
import { useFetchEvent } from "@/nostr/eventCache";
import { HIGHLIGHT_KIND, parseHighlight, type HighlightSource } from "@/nostr/highlights";
import { TOPIC_KIND, topicTitle } from "@/nostr/topicKind";
import { CalendarCard } from "./AddressableCards";
import { t, tc } from "@/i18n";

const KINDS = new Set<number>([ARTICLE_KIND, ARTICLE_DRAFT_KIND, HIGHLIGHT_KIND, TOPIC_KIND, DATE_EVENT, TIME_EVENT]);

/** カードで出す種類か（kind を持たないもの＝通知の文などは、ふつうの文） */
export function isCardKind(event: { kind?: number }): boolean {
  return typeof event.kind === "number" && KINDS.has(event.kind);
}

export type RenderBody = (event: Pick<NDKEvent, "content" | "tags">, opts: { numberOfLines?: number; collapse?: boolean }) => ReactNode;

function SourceLine({ source }: { source: HighlightSource }) {
  const article = useFetchEvent(source.type === "article" ? source.naddr : false);
  const author = useProfileValue(source.type === "article" ? source.author : undefined);
  if (source.type === "url") {
    return (
      <Pressable accessibilityRole="link" accessibilityLabel={t("ハイライトのもとのページ {host} を開く", { host: hostLabel(source.url) })} onPress={() => openUrl(source.url)} className="flex-row items-center gap-[5px]">
        <Icon name="external" size={12} tone="sub" />
        <Txt tone="sub" className="shrink text-[12px]" numberOfLines={1}>
          {hostLabel(source.url) || source.url}
        </Txt>
      </Pressable>
    );
  }
  if (source.type === "note") {
    return (
      <Pressable accessibilityRole="link" accessibilityLabel={t("ハイライトのもとの投稿を開く")} onPress={() => router.push(`/thread/${source.id}`)} className="flex-row items-center gap-[5px]">
        <Icon name="quote" size={12} tone="sub" />
        <Txt tone="sub" className="text-[12px]">
          {t("もとの投稿を見る")}
        </Txt>
      </Pressable>
    );
  }
  const title = article?.tagValue("title") || (article === undefined ? t("記事を読み込み中…") : article === null ? t("記事") : t("（題なし）"));
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("ハイライトのもとの記事「{title}」を開く", { title })}
      onPress={() => router.push(`/article/${source.naddr}`)}
      className="flex-row items-center gap-[5px]"
    >
      <Icon name="article" size={12} tone="accent" />
      <Txt tone="accent" className="shrink text-[12px] font-bold" numberOfLines={1}>
        {title}
      </Txt>
      <Txt tone="sub" className="shrink text-[11.5px]" numberOfLines={1}>
        · {displayName(author, source.author)}
      </Txt>
    </Pressable>
  );
}

/** ハイライト（NIP-84）：添えたひとこと、印を付けた文、もとの記事・投稿・ページ */
function HighlightCard({ event, numberOfLines, renderBody }: { event: Pick<NDKEvent, "content" | "tags">; numberOfLines?: number; renderBody: RenderBody }) {
  const h = parseHighlight(event);
  if (numberOfLines !== undefined) {
    return (
      <Txt className="text-[14px] leading-[21px]" numberOfLines={numberOfLines}>
        {h.comment ? `${h.comment}　` : ""}「{h.text}」
      </Txt>
    );
  }
  return (
    <View className="gap-[8px]">
      {h.comment ? renderBody({ content: h.comment, tags: event.tags }, { collapse: true }) : null}
      <View className="gap-[6px] overflow-hidden rounded-[14px] bg-soft py-[10px] pl-[16px] pr-[12px]" accessibilityLabel={t("ハイライト：{text}", { text: h.text })}>
        <View className="absolute bottom-0 left-0 top-0 w-[4px] bg-accent" />
        <View className="flex-row items-center gap-[5px]">
          <Icon name="pencil" size={12} tone="accent" />
          <Txt tone="accent" className="text-[11px] font-bold">
            {tc("note", "ハイライト")}
          </Txt>
        </View>
        <BodyText numberOfLines={10}>{h.text}</BodyText>
        {h.source ? <SourceLine source={h.source} /> : null}
      </View>
    </View>
  );
}

/** 話題（NIP-7D kind 11）：題と本文。部屋（NIP-29）の話題には印 */
function TopicCard({ event, numberOfLines, renderBody }: { event: Pick<NDKEvent, "content" | "tags">; numberOfLines?: number; renderBody: RenderBody }) {
  const title = topicTitle(event);
  const inRoom = event.tags.some((t) => t[0] === "h" && t[1]);
  return (
    <View className="gap-[6px]">
      <View className="flex-row items-center gap-[6px]">
        <View className="flex-row items-center gap-[4px] rounded-full bg-soft px-[8px] py-[2px]">
          <Icon name="list" size={11} tone="accent" />
          <Txt tone="accent" className="text-[11px] font-bold">
            {inRoom ? t("部屋の話題") : t("話題")}
          </Txt>
        </View>
      </View>
      <Txt className="text-[16px] font-bold leading-[23px]" numberOfLines={numberOfLines ?? 3} accessibilityRole="header">
        {title}
      </Txt>
      {event.content.trim() ? renderBody(event, { numberOfLines }) : null}
    </View>
  );
}

/** 予定（NIP-52）の、文だけの形（通知の数行など） */
function CalendarLine({ event, numberOfLines }: { event: NDKEvent; numberOfLines: number }) {
  const info = parseCalendar(event);
  return (
    <Txt className="text-[14px]" numberOfLines={numberOfLines}>
      📅 {info?.title ?? t("イベント")}
    </Txt>
  );
}

/** カードの種類ごとに描く。depth は引用の入れ子の深さ、numberOfLines は文だけを数行（通知など） */
export function KindContent({ event, numberOfLines, depth = 0, renderBody }: { event: NDKEvent; numberOfLines?: number; depth?: number; renderBody: RenderBody }) {
  switch (event.kind) {
    case ARTICLE_KIND:
    case ARTICLE_DRAFT_KIND:
      return numberOfLines !== undefined ? (
        <Txt className="text-[14px]" numberOfLines={numberOfLines}>
          📰 {event.tagValue("title") || t("記事")}
        </Txt>
      ) : (
        <ArticleCard event={event} showAuthor={false} compact={depth > 0} />
      );
    case HIGHLIGHT_KIND:
      return <HighlightCard event={event} numberOfLines={numberOfLines} renderBody={renderBody} />;
    case TOPIC_KIND:
      return <TopicCard event={event} numberOfLines={numberOfLines} renderBody={renderBody} />;
    case DATE_EVENT:
    case TIME_EVENT:
      return numberOfLines !== undefined ? <CalendarLine event={event} numberOfLines={numberOfLines} /> : <CalendarCard event={event} />;
    default:
      return renderBody(event, { numberOfLines });
  }
}
