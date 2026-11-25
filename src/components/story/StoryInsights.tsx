// 自分の Kemuri の「見た人・反応」パネル（Instagram の「アクティビティ」と同じ）：
//   見た人・リアクション（だれが何を）・コメント・ステッカーの結果（投票の内訳・クイズの正解の数・質問の答え・スライダーの平均）
// データは stories.ts の useStoryViewers と、nostr/storyComments.ts。人の名前と一緒に出すものは、置き場に入る前に確かめてある
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { ReactionGlyph } from "@/components/note/ReactionChips";
import { CommentList, ReactionSummary, StoryPanel } from "@/components/story/StoryComments";
import { stickerLabel } from "@/components/story/StoryLayers";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { displayName, relativeTime } from "@/lib/format";
import { useStickerResults, type StoryComment, type StoryReactions } from "@/nostr/storyComments";
import { percentOf, type StorySticker } from "@/nostr/storyStickers";
import type { Story } from "@/nostr/stories";
import { ACTION_COLORS } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";

export type InsightTab = "viewers" | "reactions" | "comments" | "results";

/** 人の行（アイコン・名前・右に添えるもの） */
function PersonRow({ pubkey, at, right, sub }: { pubkey: string; at?: number; right?: React.ReactNode; sub?: string }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={name} onPress={() => router.push(`/user/${pubkey}`)} className="flex-row items-center gap-[10px] px-[16px] py-[8px]">
      <Avatar pubkey={pubkey} size={36} />
      <View className="flex-1" style={{ minWidth: 0 }}>
        <Txt className="text-[14px] font-bold" numberOfLines={1}>
          {name}
        </Txt>
        {sub || at ? (
          <Txt className="text-[12px] leading-[17px]" tone="sub" numberOfLines={3}>
            {sub ?? relativeTime(at)}
          </Txt>
        ) : null}
      </View>
      {right}
    </Pressable>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <View className="items-center px-[24px] py-[28px]">
      <Txt className="text-center text-[14px] leading-[20px]" tone="sub">
        {text}
      </Txt>
    </View>
  );
}

/** ステッカー 1 つの結果 */
function StickerResultCard({ story, sticker }: { story: Story; sticker: StorySticker }) {
  const { colors } = useTheme();
  const r = useStickerResults(story, sticker);
  const head = (
    <Txt className="text-[14px] font-bold" numberOfLines={2}>
      {stickerLabel(sticker)}
    </Txt>
  );
  if (r.type === "poll" || r.type === "quiz") {
    const options = sticker.type === "poll" || sticker.type === "quiz" ? sticker.options : [];
    return (
      <View className="mx-[16px] mb-[10px] rounded-[16px] bg-chip p-[12px]" style={{ gap: 6 }}>
        {head}
        {options.map((o, i) => {
          const pct = percentOf(r.counts[i] ?? 0, r.total);
          const right = r.type === "quiz" && i === r.correct;
          return (
            <View key={i} className="overflow-hidden rounded-[10px] bg-panel" style={{ minHeight: 34, justifyContent: "center" }} accessibilityLabel={t("{o}：{n} 票（{pct}%）", { o, n: r.counts[i] ?? 0, pct })}>
              <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${pct}%`, backgroundColor: right ? ACTION_COLORS.repost : colors.soft, opacity: right ? 0.3 : 1 }} />
              <View className="flex-row items-center px-[10px]">
                <Txt className="flex-1 text-[13px] font-bold" numberOfLines={1}>
                  {right ? `✓ ${o}` : o}
                </Txt>
                <Txt className="text-[12px] font-bold" tone="sub">
                  {t("{n} 票", { n: r.counts[i] ?? 0 })} · {pct}%
                </Txt>
              </View>
            </View>
          );
        })}
        <Txt className="text-[12px]" tone="sub">
          {r.type === "quiz" ? t("{n} 人が答え、{right} 人が正解", { n: r.total, right: r.right }) : t("{n} 人が答えました", { n: r.total })}
        </Txt>
      </View>
    );
  }
  if (r.type === "slider")
    return (
      <View className="mx-[16px] mb-[10px] rounded-[16px] bg-chip p-[12px]" style={{ gap: 6 }}>
        {head}
        <Txt className="text-[13px]">
          {r.average != null ? t("{n} 人の平均 {avg}", { n: r.total, avg: r.average }) : t("まだだれも答えていません")}
        </Txt>
      </View>
    );
  if (r.type === "question")
    return (
      <View className="mb-[10px]">
        <View className="mx-[16px] rounded-[16px] bg-chip p-[12px]">
          {head}
          <Txt className="mt-[4px] text-[12px]" tone="sub">
            {t("{n} 件の答え", { n: r.total })}
          </Txt>
        </View>
        {r.answers.map((a) => (
          <PersonRow key={a.id} pubkey={a.pubkey} sub={a.text} />
        ))}
      </View>
    );
  return null;
}

export function StoryInsights({
  story,
  viewers,
  reactions,
  comments,
  initial,
  bottom,
  onClose,
}: {
  story: Story;
  viewers: { pubkey: string; at?: number; emoji?: string }[];
  reactions: StoryReactions;
  comments: StoryComment[];
  initial: InsightTab;
  bottom: number;
  onClose: () => void;
}) {
  const answerable = useMemo(() => (story.stickers ?? []).filter((s) => s.type === "poll" || s.type === "quiz" || s.type === "slider" || s.type === "question"), [story.stickers]);
  const tabs = useMemo(
    () =>
      [
        { id: "viewers" as const, label: t("見た人 {n}", { n: viewers.length }) },
        { id: "reactions" as const, label: t("リアクション {n}", { n: reactions.total }) },
        { id: "comments" as const, label: t("コメント {n}", { n: comments.length }) },
        ...(answerable.length ? [{ id: "results" as const, label: t("答え") }] : []),
      ] satisfies { id: InsightTab; label: string }[],
    [viewers.length, reactions.total, comments.length, answerable.length],
  );
  const [tab, setTab] = useState<InsightTab>(initial);
  return (
    <StoryPanel title={t("この Kemuri のアクティビティ")} onClose={onClose} bottom={bottom}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingBottom: 10 }}>
        {tabs.map((x) => (
          <Pressable
            key={x.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === x.id }}
            accessibilityLabel={x.label}
            onPress={() => setTab(x.id)}
            className={`h-[34px] items-center justify-center rounded-full px-[14px] ${tab === x.id ? "bg-accent" : "bg-chip"}`}
          >
            <Txt className="text-[13px] font-bold" tone={tab === x.id ? "panel" : undefined}>
              {x.label}
            </Txt>
          </Pressable>
        ))}
      </ScrollView>
      <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingBottom: 12 }}>
        {tab === "viewers" ? (
          viewers.length ? (
            viewers.map((v) => (
              <PersonRow
                key={v.pubkey}
                pubkey={v.pubkey}
                at={v.at}
                right={
                  v.emoji ? (
                    <Txt maxFontSizeMultiplier={1} className="text-[20px]">
                      {v.emoji}
                    </Txt>
                  ) : undefined
                }
              />
            ))
          ) : (
            <Empty text={t("まだだれも見ていません。見た人の Noroshi が知らせるので、ほかのアプリで見た人・知らせない設定の人は出ません")} />
          )
        ) : tab === "reactions" ? (
          reactions.recent.length ? (
            <>
              <ReactionSummary reactions={reactions} />
              {reactions.recent.map((r) => (
                <PersonRow key={r.id} pubkey={r.pubkey} at={r.createdAt} right={<ReactionGlyph label={r.content === "+" ? "❤️" : r.content} url={r.emojiUrl ?? undefined} size={22} />} />
              ))}
            </>
          ) : (
            <Empty text={t("まだリアクションはありません")} />
          )
        ) : tab === "comments" ? (
          <CommentList comments={comments} canHeart={false} empty={story.comments === "author" || story.close ? t("まだ届いていません。メッセージは DM に届きます") : t("まだコメントはありません")} />
        ) : (
          answerable.map((s) => <StickerResultCard key={s.id} story={story} sticker={s} />)
        )}
      </ScrollView>
    </StoryPanel>
  );
}
