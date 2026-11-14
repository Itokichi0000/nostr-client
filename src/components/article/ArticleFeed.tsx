// 記事の一覧（NIP-23）：人たちの公開した長い記事を、新しい順にカードで並べる。ホームの「記事」のフィードと、記事の画面で使う
import { router } from "expo-router";
import { FlatList, View } from "react-native";

import { Button } from "@/components/Button";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { explainReadonly } from "@/components/note/noteMenu";
import { useCanSign } from "@/nostr/account";
import { useArticles } from "@/nostr/articles";
import { ArticleCard } from "./ArticleCard";
import { t } from "@/i18n";

/** 「記事を書く」のボタン（読み取り専用では、押したらわけを出す） */
export function WriteArticleButton() {
  const canSign = useCanSign();
  return <Button label={t("記事を書く")} icon="pencil" variant="accent" onPress={canSign ? () => router.push("/article-new") : explainReadonly} />;
}

export function ArticleFeed({ authors, onScrolled }: { authors: string[]; onScrolled?: (y: number) => void }) {
  const { events, loading } = useArticles(authors);
  return (
    <FlatList
      data={events}
      keyExtractor={(e) => e.id}
      contentContainerStyle={{ padding: 12, gap: 12, paddingBottom: 120 }}
      onScroll={onScrolled ? (e) => onScrolled(e.nativeEvent.contentOffset.y) : undefined}
      scrollEventThrottle={64}
      ListHeaderComponent={
        <View className="flex-row">
          <WriteArticleButton />
        </View>
      }
      renderItem={({ item }) => <ArticleCard event={item} />}
      ListEmptyComponent={
        loading && authors.length > 0 ? (
          <SkeletonRows count={3} />
        ) : (
          <EmptyState title={t("まだ記事がありません")} body={t("フォローの人が長い記事（NIP-23）を書くと、ここに新しい順に並びます")} />
        )
      }
    />
  );
}
