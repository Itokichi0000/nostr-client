import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";

import { ArticleBody, blockTexts, type HighlightMark } from "@/components/article/ArticleBody";
import { openHighlightComposer, openHighlightList, openParagraphMenu } from "@/components/article/highlightSheet";
import { useWebSelection } from "@/components/article/useWebSelection";
import { Avatar } from "@/components/Avatar";
import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { NoteActions, useHandle } from "@/components/note/NoteRow";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { isMediaUrl } from "@/lib/mediaUrl";
import { displayName, fullTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { ARTICLE_DRAFT_KIND } from "@/nostr/articles";
import { useFetchEvent } from "@/nostr/eventCache";
import { useArticleHighlights } from "@/nostr/highlights";
import { watchStats } from "@/nostr/stats";
import { t } from "@/i18n";

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** どの段落に、いくつハイライトが付いているか（ハイライトの文がその段落に含まれるもの。最初に見つかった段落に数える） */
function markBlocks(texts: string[], highlights: NDKEvent[], me: string | null): { marks: Map<number, HighlightMark>; byBlock: Map<number, NDKEvent[]> } {
  const marks = new Map<number, HighlightMark>();
  const byBlock = new Map<number, NDKEvent[]>();
  const plain = texts.map(norm);
  for (const h of highlights) {
    const t = norm(h.content);
    if (!t) continue;
    const i = plain.findIndex((p) => p.length > 0 && p.includes(t));
    if (i < 0) continue;
    const cur = marks.get(i) ?? { count: 0, mine: false };
    marks.set(i, { count: cur.count + 1, mine: cur.mine || h.pubkey === me });
    byBlock.set(i, [...(byBlock.get(i) ?? []), h]);
  }
  return { marks, byBlock };
}

/** 長文記事（NIP-23 kind 30023）を読む画面。本文は Markdown。文をハイライト（NIP-84）できる */
export default function ArticleScreen() {
  const { naddr = "" } = useLocalSearchParams<{ naddr: string }>();
  const event = useFetchEvent(naddr);
  const pubkey = event?.pubkey;
  const profile = useProfileValue(pubkey);
  const handle = useHandle(profile, pubkey ?? "");
  const me = useAccount((s) => s.pubkey);
  // いいね・リポスト・Zap の数と、自分が反応済みか
  const eventId = event?.id;
  useEffect(() => {
    if (eventId && event) watchStats([event], me);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 同じ id の写しが替わっても聞き直さない
  }, [eventId, me]);

  const draft = event?.kind === ARTICLE_DRAFT_KIND;
  const { highlights, add } = useArticleHighlights(draft ? null : event);
  const texts = useMemo(() => (event ? blockTexts(event.content) : []), [event]);
  const { marks, byBlock } = useMemo(() => markBlocks(texts, highlights, me), [texts, highlights, me]);
  const selection = useWebSelection(!!event && !draft);

  const highlight = useCallback(
    (text: string) => {
      if (!event) return;
      const t = norm(text);
      const context = texts.find((p) => norm(p).includes(t));
      openHighlightComposer(event, text, context, add);
    },
    [event, texts, add],
  );
  const onLongPressBlock = useCallback((plain: string) => event && openParagraphMenu(event, plain, add), [event, add]);
  const onShowMarks = useCallback((i: number) => openHighlightList(t("この段落のハイライト"), byBlock.get(i) ?? []), [byBlock]);

  const title = event?.tagValue("title") || "untitled";
  const imageTag = event?.tagValue("image");
  const image = isMediaUrl(imageTag) ? imageTag : undefined;
  const summary = event?.tagValue("summary");
  const published = Number(event?.tagValue("published_at")) || event?.created_at;
  const tags = event?.tags ?? [];
  const hashtags = tags.filter((t) => t[0] === "t" && t[1]).map((t) => t[1]);
  const mine = !!event && event.pubkey === me;

  return (
    <ScreenFrame>
      <Window
        title={draft ? t("記事の下書き") : t("記事")}
        onClose={goBack}
        right={
          mine ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("この記事を書き直す")}
              hitSlop={8}
              onPress={() => router.push({ pathname: "/article-new", params: { naddr } })}
              className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip"
            >
              <Icon name="pencil" size={16} tone="accent" />
            </Pressable>
          ) : undefined
        }
      >
        {event === undefined ? (
          <Txt tone="sub" className="p-[12px] text-[12px]">
            {t("読み込み中…")}
          </Txt>
        ) : event === null ? (
          <Txt tone="sub" className="p-[12px] text-[12px]">
            {t("記事が見つかりませんでした")}
          </Txt>
        ) : (
          <View className="flex-1">
            <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
              {image ? <Image source={{ uri: image }} style={{ width: "100%", aspectRatio: 2 }} contentFit="cover" /> : null}
              <View className="gap-[10px] p-[12px]">
                {draft ? (
                  <View className="self-start rounded-full bg-chip px-[10px] py-[3px]">
                    <Txt tone="sub" className="text-[11.5px] font-bold">
                      {t("下書き（まだ公開していません）")}
                    </Txt>
                  </View>
                ) : null}
                <Txt className="text-[24px] leading-[32px]" accessibilityRole="header">
                  {title}
                </Txt>
                {summary ? (
                  <Txt tone="sub" className="text-[13px] leading-[21px]">
                    {summary}
                  </Txt>
                ) : null}
                {pubkey ? (
                  <Pressable accessibilityRole="link" onPress={() => router.push(`/user/${pubkey}`)} className="flex-row items-center gap-[10px]">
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
                      <Txt key={t} tone="accent" onPress={() => router.push(`/tag/${encodeURIComponent(t)}`)} className="rounded-full bg-soft px-[8px] py-[2px] text-[12px]">
                        #{t}
                      </Txt>
                    ))}
                  </View>
                ) : null}
                {highlights.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("ハイライト {n} 件を見る", { n: highlights.length })}
                    onPress={() => openHighlightList(t("ハイライト {n} 件", { n: highlights.length }), highlights)}
                    className="flex-row items-center gap-[6px] self-start rounded-full bg-soft px-[10px] py-[4px]"
                  >
                    <Icon name="pencil" size={13} tone="accent" />
                    <Txt tone="accent" className="text-[12.5px] font-bold">
                      {t("ハイライト {n} 件", { n: highlights.length })}
                    </Txt>
                  </Pressable>
                ) : !draft ? (
                  <Txt tone="sub" className="text-[11.5px] leading-[17px]">
                    {Platform.OS === "web" ? t("気になった文を選ぶと、ハイライトできます") : t("段落を長押しすると、ハイライトできます")}
                  </Txt>
                ) : null}
              </View>
              <DashedLine />
              <View className="p-[12px]">
                <ArticleBody nativeID="article-body" content={event.content} tags={tags} marks={marks} onShowMarks={onShowMarks} onLongPressBlock={draft ? undefined : onLongPressBlock} />
              </View>
              <DashedLine />
              {draft ? null : (
                <View className="px-[12px] py-[10px]">
                  <NoteActions event={event} name={displayName(profile, event.pubkey)} />
                </View>
              )}
            </ScrollView>
            {selection.text ? (
              <View pointerEvents="box-none" className="absolute bottom-[18px] left-0 right-0 items-center">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("選んだ文をハイライト")}
                  onPress={() => {
                    const text = selection.text;
                    selection.clear();
                    if (text) highlight(text);
                  }}
                  className="flex-row items-center gap-[8px] rounded-full bg-accent px-[16px] py-[10px]"
                  style={{ boxShadow: "0 6px 18px rgba(0,0,0,0.18)" }}
                >
                  <Icon name="pencil" size={16} tone="panel" />
                  <Txt tone="panel" className="text-[14px] font-bold">
                    {t("選んだ文をハイライト")}
                  </Txt>
                </Pressable>
              </View>
            ) : null}
          </View>
        )}
      </Window>
    </ScreenFrame>
  );
}
