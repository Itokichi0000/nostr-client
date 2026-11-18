// 回覧板モード（modeKairan）：人のリスト（NIP-51 kind 30000。nostr/peopleLists.ts）を選び、その人たちの投稿を回覧板の紙に。
// リアクションは「ハンコ」の絵（押した人の名前のはじめの 1 文字。押した人がわからない分は数だけ）。ハンコを押す（リアクション）のは、
// 投稿を押して開くふつうのスレッドの画面で。リストの人の投稿は useNoteFeed で読む（ホームのリストのフィードと同じ形。開いているあいだだけ）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { NDKKind } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { memo, useCallback, useEffect, useMemo } from "react";
import { FlatList, Pressable, ScrollView, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { BodyText, Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { hashList } from "@/lib/format";
import { setPlayOpt, usePlayOpt } from "@/lib/play/opts";
import { wantReactionDetail, type NoteStats } from "@/nostr/stats";
import { useMyPeopleLists, type PeopleList } from "@/nostr/peopleLists";
import { useNoteFeed, type NoteFeed } from "@/nostr/useNoteFeed";
import { registerViewMode, type ViewModeProps } from "../registry";
import { modeText, openThread, useModeNotes, useModeStats, useName } from "../modeFeed";
import { hankoChar, shortDate } from "../modes2Math";

/** ハンコの朱色（絵の色） */
const SHU = "#d7263d";
/** 1 つの投稿に出すハンコの数 */
const MAX_HANKO = 6;

function Hanko({ pubkey }: { pubkey: string }) {
  const name = useName(pubkey);
  return (
    <View
      testID="mode-kairan-hanko"
      accessibilityLabel={t("{name} のハンコ", { name })}
      style={{ width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: SHU, alignItems: "center", justifyContent: "center", transform: [{ rotate: "-8deg" }] }}
    >
      <Txt round style={{ color: SHU }} className="text-[13px]" maxFontSizeMultiplier={1}>
        {hankoChar(name)}
      </Txt>
    </View>
  );
}

/** 押した人（署名を確かめた人。中身を問わず、重ねない） */
function stampers(s: NoteStats | undefined): string[] {
  if (!s) return [];
  const out = new Set<string>();
  for (const list of Object.values(s.emojiBy)) for (const pk of list) out.add(pk);
  return [...out].slice(0, MAX_HANKO);
}

const Sheet = memo(function Sheet({ event, stats }: { event: NDKEvent; stats: NoteStats | undefined }) {
  const name = useName(event.pubkey);
  const who = stampers(stats);
  const count = Math.max(stats?.likes ?? 0, who.length);
  const rest = count - who.length;
  // 押した人（ハンコの名前）は、署名を確かめたリアクションからだけ出す（stats.ts。出している投稿の分だけ確かめる）
  const reacted = (stats?.likes ?? 0) > 0;
  useEffect(() => {
    if (reacted) wantReactionDetail(event.id, true);
  }, [event.id, reacted]);
  return (
    <Pressable
      testID="mode-kairan-sheet"
      accessibilityRole="link"
      accessibilityLabel={t("{name} の回覧（ハンコ {n}）。押すと投稿へ", { name, n: count })}
      onPress={() => openThread(event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      className="gap-[6px] border-b border-dashed border-line px-[14px] py-[12px]"
    >
      <View className="flex-row items-baseline justify-between gap-[8px]">
        <Txt round numberOfLines={1} className="flex-shrink text-[14px]">
          {name}
        </Txt>
        <Txt tone="sub" className="text-[11px]">
          {shortDate(event.created_at ?? 0)}
        </Txt>
      </View>
      <BodyText size="sm" numberOfLines={6}>
        {modeText(event)}
      </BodyText>
      <View className="flex-row flex-wrap items-center gap-[6px] pt-[2px]">
        <Txt tone="sub" className="text-[11px]">
          {t("確認印")}
        </Txt>
        {who.map((pk) => (
          <Hanko key={pk} pubkey={pk} />
        ))}
        {rest > 0 ? (
          <Txt style={{ color: SHU }} className="text-[12px]">
            {`+${rest}`}
          </Txt>
        ) : null}
        {count === 0 ? (
          <Txt tone="sub" className="text-[11px]">
            {t("まだだれも押していません")}
          </Txt>
        ) : null}
      </View>
    </Pressable>
  );
});

function Board({ feed, list }: { feed: NoteFeed; list: PeopleList }) {
  const { shown, more } = useModeNotes(feed, { step: 30 });
  const ids = useMemo(() => shown.map((e) => e.id), [shown]);
  const stats = useModeStats(feed, ids);
  const renderItem = useCallback(({ item }: { item: NDKEvent }) => <Sheet event={item} stats={stats[item.id]} />, [stats]);
  return (
    <FlatList
      testID="mode-kairan"
      data={shown}
      keyExtractor={(e) => e.id}
      renderItem={renderItem}
      extraData={stats}
      ListHeaderComponent={
        <View className="items-center gap-[4px] border-b-2 border-fg px-[14px] pb-[10px] pt-[14px]">
          <Txt round className="text-[22px] tracking-[8px]">
            {t("回覧板")}
          </Txt>
          <Txt tone="sub" numberOfLines={1} className="text-[12px]">
            {t("{name}（{n} 人）", { name: list.title || t("名前のないリスト"), n: list.pubkeys.length })}
          </Txt>
          <Txt tone="sub" className="text-center text-[11px] leading-[16px]">
            {t("読んだらハンコを。押すと投稿が開き、そこでリアクションできます")}
          </Txt>
        </View>
      }
      contentContainerStyle={{ paddingBottom: 100 }}
      onEndReached={more}
      onEndReachedThreshold={1.5}
      ListEmptyComponent={feed.eose ? <EmptyState title={t("まだ回ってきた投稿がありません")} /> : <View className="p-[16px]"><Loading /></View>}
    />
  );
}

function KairanMode(_props: ViewModeProps) {
  const { lists, ready } = useMyPeopleLists();
  const saved = usePlayOpt<string>("modeKairan", "list", "");
  const list = lists.find((l) => l.d === saved) ?? lists[0] ?? null;
  const members = useMemo(() => list?.pubkeys ?? [], [list]);
  const feed = useNoteFeed(members.length > 0 ? { kinds: [NDKKind.Text], authors: members } : null, `mode-kairan:${list?.d ?? ""}`, undefined, {
    revision: hashList(members),
    verifyOnShow: true,
  });
  if (!list)
    return ready ? (
      <EmptyState title={t("人のリストがありません")} body={t("リストを作ると、その人たちの投稿が回覧板で回ってきます")} action={{ label: t("リストを作る"), icon: "list", onPress: () => router.push("/lists") }} />
    ) : (
      <View className="p-[16px]">
        <Loading />
      </View>
    );
  return (
    <View className="flex-1">
      <ScrollView
        horizontal
        scrollsToTop={false}
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, flexShrink: 0 }}
        contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingVertical: 6 }}
        accessibilityRole="radiogroup"
        accessibilityLabel={t("回すリスト")}
      >
        {lists.map((l) => {
          const selected = l.d === list.d;
          return (
            <Pressable
              key={l.d}
              accessibilityRole="radio"
              accessibilityLabel={t("回すリスト：{name}", { name: l.title || t("名前のないリスト") })}
              accessibilityState={{ checked: selected }}
              aria-checked={selected}
              onPress={() => {
                feedback.tap();
                setPlayOpt("modeKairan", "list", l.d);
              }}
              className={`h-[30px] justify-center rounded-full px-[12px] ${selected ? "bg-accent" : "bg-chip"}`}
            >
              <Txt round numberOfLines={1} tone={selected ? "panel" : "sub"} className="text-[12px]">
                {l.title || t("名前のないリスト")}
              </Txt>
            </Pressable>
          );
        })}
      </ScrollView>
      <View className="mx-[10px] mb-[4px] flex-1 overflow-hidden rounded-[10px] border border-line bg-panel">
        {members.length === 0 ? <EmptyState title={t("このリストにはまだだれもいません")} /> : <Board key={list.d} feed={feed} list={list} />}
      </View>
    </View>
  );
}

registerViewMode({ id: "kairan", label: "回覧板モード", icon: "megaphone", play: "modeKairan", Component: KairanMode }); // i18n-ignore
