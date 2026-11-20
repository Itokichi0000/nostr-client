// 長い記事（NIP-23）：フォローの人の記事と、自分の記事・下書き。ここから記事を書く
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";

import { ArticleCard } from "@/components/article/ArticleCard";
import { ArticleFeed, WriteArticleButton } from "@/components/article/ArticleFeed";
import { FeedSwipe, tabNeighbors } from "@/components/home/FeedSwipe";
import { FeedTabs } from "@/components/home/FeedTabs";
import { Icon } from "@/components/icons/Icon";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { fullTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { parseArticle, useMyArticles } from "@/nostr/articles";
import { t } from "@/i18n";

type Tab = "follow" | "mine";
const TABS_ORDER: readonly Tab[] = ["follow", "mine"];

function DraftRow({ event }: { event: NDKEvent }) {
  const a = parseArticle(event);
  if (!a) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("下書き：{title}。押すと続きを書きます", { title: a.title || t("（題なし）") })}
      onPress={() => router.push({ pathname: "/article-new", params: { naddr: a.naddr } })}
      className="flex-row items-center gap-[10px] rounded-[14px] border border-dashed border-line bg-panel px-[12px] py-[10px]"
    >
      <Icon name="draft" size={18} tone="sub" />
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[14.5px] font-bold" numberOfLines={1}>
          {a.title || t("（題なし）")}
        </Txt>
        <Txt tone="sub" className="text-[11.5px]">
          {t("下書き · {time} に保存", { time: fullTime(event.created_at) })}
        </Txt>
      </View>
      <Icon name="chevron-right" size={16} tone="sub" />
    </Pressable>
  );
}

function MyArticles({ me }: { me: string | null }) {
  const { published, drafts, loading } = useMyArticles(me);
  const rows = useMemo(() => [...drafts.map((e) => ({ e, draft: true })), ...published.map((e) => ({ e, draft: false }))], [drafts, published]);
  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => r.e.id}
      contentContainerStyle={{ padding: 12, gap: 12, paddingBottom: 80 }}
      ListHeaderComponent={
        <View className="gap-[8px]">
          <View className="flex-row">
            <WriteArticleButton />
          </View>
          {drafts.length > 0 ? (
            <Txt tone="sub" className="text-[11.5px] leading-[17px]">
              {t("下書きはリレーに置かれ、公開の一覧には出ませんが、だれでも読める形です（暗号化はしていません）")}
            </Txt>
          ) : null}
        </View>
      }
      renderItem={({ item }) => (item.draft ? <DraftRow event={item.e} /> : <ArticleCard event={item.e} showAuthor={false} />)}
      ListEmptyComponent={loading && me ? <SkeletonRows count={2} /> : <EmptyState title={t("まだ記事を書いていません")} body={t("長い文章を、見出しや画像つきで書けます（Markdown）")} />}
    />
  );
}

export default function ArticlesScreen() {
  const me = useAccount((s) => s.pubkey);
  const followSet = useFollows();
  const authors = useMemo(() => [...new Set([...followSet])].sort(), [followSet]);
  const [tab, setTab] = useState<Tab>("follow");
  return (
    <ScreenFrame>
      <Window title={t("記事")} status={t("長い記事（NIP-23）")} onClose={goBack}>
        <FeedTabs<Tab>
          homeFeeds={false}
          tabs={[
            { id: "follow", label: t("フォローの人"), icon: "users" },
            { id: "mine", label: t("自分の記事"), icon: "pencil" },
          ]}
          current={tab}
          onSelect={setTab}
        />
        {/* 横にはらうと、となりのタブへ */}
        <FeedSwipe enabled motionKey={tab} {...tabNeighbors(TABS_ORDER, tab, setTab)}>
          {tab === "follow" ? <ArticleFeed authors={authors} /> : <MyArticles me={me} />}
        </FeedSwipe>
      </Window>
    </ScreenFrame>
  );
}
