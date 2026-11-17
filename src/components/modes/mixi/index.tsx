// mixi モード（modeMixi）：左に「マイミク」（相互フォローの人。フォローの人のフォロー一覧を #p でまとめて聞く。modes2Feed.ts の useMutuals）、
// 本文は「日記」のような一覧（記事 NIP-23 があれば先に、そのあとにふつうの投稿。タイトル＝本文の 1 行目・コメントの数＝返信の数）。
// 広い画面は左右、スマホは上下（マイミクは横に並べる）。押すとスレッド・マイミクを押すとその人のプロフィール
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { useAccount } from "@/nostr/account";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { registerViewMode, type ViewModeProps } from "../registry";
import { modeText, openThread, useModeFilter, useModeNotes, useModeStats, useName } from "../modeFeed";
import { useLiveFeed, useMutuals } from "../modes2Feed";
import { shortDate } from "../modes2Math";
import { firstLine } from "../modesMath";

const ARTICLE_KIND = 30023;
/** 先に出す記事の数 */
const MAX_ARTICLES = 10;
/** 左の列に出すマイミクの数（「すべて」で全員） */
const MYMIXI_SHOWN = 9;

const isArticle = (e: NDKEvent) => e.kind === ARTICLE_KIND;
const articleTitle = (e: NDKEvent) => e.tags.find((tag) => tag[0] === "title")?.[1]?.trim() ?? "";

const MyMixi = memo(function MyMixi({ pubkey, size }: { pubkey: string; size: number }) {
  const name = useName(pubkey);
  return (
    <Pressable
      testID="mode-mixi-friend"
      accessibilityRole="link"
      accessibilityLabel={t("マイミク：{name}", { name })}
      onPress={() => router.push(`/user/${pubkey}`)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, width: size + 12, alignItems: "center", gap: 3 })}
    >
      <Avatar pubkey={pubkey} size={size} radius={6} />
      <Txt numberOfLines={1} className="text-center text-[10px]" style={{ width: size + 12 }}>
        {name}
      </Txt>
    </Pressable>
  );
});

/** マイミクの箱。row：スマホ（横に並べる） */
function MyMixiBox({ list, loading, row }: { list: string[]; loading: boolean; row: boolean }) {
  const [all, setAll] = useState(false);
  const shown = row || all ? list : list.slice(0, MYMIXI_SHOWN);
  const head = (
    <View className="flex-row items-center justify-between">
      <Txt round className="text-[13px]">
        {t("マイミク（{n}人）", { n: list.length })}
      </Txt>
      {!row && list.length > MYMIXI_SHOWN ? (
        <Pressable accessibilityRole="button" onPress={() => setAll((v) => !v)} hitSlop={8}>
          <Txt tone="accent" className="text-[11px]">
            {all ? t("たたむ") : t("すべて")}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
  const body =
    list.length === 0 ? (
      loading ? (
        <Loading label={t("マイミクを探しています")} />
      ) : (
        <Txt tone="sub" className="text-[11px] leading-[16px]">
          {t("相互フォローの人がまだいません")}
        </Txt>
      )
    ) : row ? (
      <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6 }}>
        {shown.map((pk) => (
          <MyMixi key={pk} pubkey={pk} size={44} />
        ))}
      </ScrollView>
    ) : (
      <View className="flex-row flex-wrap" style={{ gap: 6 }}>
        {shown.map((pk) => (
          <MyMixi key={pk} pubkey={pk} size={50} />
        ))}
      </View>
    );
  return (
    <View testID="mode-mixi-mymixi" className="gap-[8px] rounded-[10px] border border-line bg-panel p-[10px]">
      {head}
      {body}
    </View>
  );
}

type Entry = { event: NDKEvent; article: boolean; comments: number };

const DiaryRow = memo(function DiaryRow({ entry }: { entry: Entry }) {
  const name = useName(entry.event.pubkey);
  const text = modeText(entry.event);
  const title = (entry.article ? articleTitle(entry.event) : "") || firstLine(text, 50) || t("（写真の日記）");
  const date = shortDate(entry.event.created_at ?? 0);
  return (
    <Pressable
      testID={entry.article ? "mode-mixi-article" : "mode-mixi-diary"}
      accessibilityRole="link"
      accessibilityLabel={t("{title}（{name}・コメント {n}）。押すと日記へ", { title, name, n: entry.comments })}
      onPress={() => openThread(entry.event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="flex-row gap-[10px] border-b border-line px-[12px] py-[10px]"
    >
      <Txt tone="sub" className="w-[78px] text-[11px] leading-[18px]">
        {date}
      </Txt>
      <View className="min-w-0 flex-1 gap-[2px]">
        <Txt numberOfLines={2} className="text-[14px] leading-[19px]">
          <Txt tone="accent" inherit>
            {entry.article ? "◆ " : "■ "}
          </Txt>
          {title}
          <Txt tone="sub" inherit>
            {` (${entry.comments})`}
          </Txt>
        </Txt>
        <Txt tone="sub" numberOfLines={1} className="text-[11px]">
          {entry.article ? t("{name} の日記（記事）", { name }) : t("{name} の日記", { name })}
        </Txt>
      </View>
    </Pressable>
  );
});

function MixiMode({ feed }: ViewModeProps) {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  const mutuals = useMutuals(me, follows);
  // 新着をそのまま入れる（タイムラインが止めていった feed を、見えているあいだ動かす）
  useLiveFeed(feed);
  const keep = useModeFilter();
  const { shown, more } = useModeNotes(feed, { step: 30 });
  const articlesRaw = useMemo(() => feed.events.filter((e) => isArticle(e) && keep(e)).slice(0, MAX_ARTICLES), [feed.events, keep]);
  const articles = useVerifiedOnly(articlesRaw);
  const all = useMemo(() => [...articles, ...shown], [articles, shown]);
  const ids = useMemo(() => all.map((e) => e.id), [all]);
  const stats = useModeStats(feed, ids);
  const entries = useMemo<Entry[]>(() => all.map((e) => ({ event: e, article: isArticle(e), comments: stats[e.id]?.replies ?? 0 })), [all, stats]);
  const box = <MyMixiBox list={mutuals.list} loading={mutuals.loading} row={!wide} />;
  const renderItem = useCallback(({ item }: { item: Entry }) => <DiaryRow entry={item} />, []);
  const list = (
    <FlatList
      testID="mode-mixi"
      data={entries}
      keyExtractor={(x) => x.event.id}
      renderItem={renderItem}
      ListHeaderComponent={
        <View className="gap-[10px] px-[12px] pt-[10px]">
          {wide ? null : box}
          <Txt round className="text-[15px]">
            {t("最新の日記")}
          </Txt>
        </View>
      }
      contentContainerStyle={{ paddingBottom: 100 }}
      onEndReached={more}
      onEndReachedThreshold={1.5}
      ListEmptyComponent={feed.eose ? <EmptyState title={t("日記がありません")} /> : <View className="p-[16px]"><Loading /></View>}
    />
  );
  if (!wide) return list;
  return (
    <View className="flex-1 flex-row gap-[12px] px-[12px]">
      <ScrollView style={{ width: 230, flexGrow: 0 }} contentContainerStyle={{ paddingVertical: 10 }}>
        {box}
      </ScrollView>
      <View className="min-w-0 flex-1">{list}</View>
    </View>
  );
}

registerViewMode({ id: "mixi", label: "mixi モード", icon: "users", play: "modeMixi", Component: MixiMode }); // i18n-ignore
