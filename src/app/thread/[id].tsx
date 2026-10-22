import { NDKKind, getEventReplyId, getRootEventId, nip19, type NDKEvent } from "@nostr-dev-kit/ndk";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { NoteRow } from "@/components/note/NoteRow";
import { ScrollLock } from "@/components/note/SwipeRow";
import { explainReadonly } from "@/components/note/noteMenu";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useAccount, useCanSign } from "@/nostr/account";
import { useNote } from "@/nostr/eventCache";
import { watchStats } from "@/nostr/stats";
import { useMuteFilter } from "@/nostr/mute";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useTheme } from "@/theme/ThemeProvider";
import { goBack } from "@/lib/nav";

function idFromParam(param: string): string | null {
  const s = param.replace(/^nostr:/, "");
  if (/^[0-9a-f]{64}$/i.test(s)) return s.toLowerCase();
  try {
    const d = nip19.decode(s);
    if (d.type === "note") return d.data;
    if (d.type === "nevent") return d.data.id;
  } catch {
    // 読めない形式
  }
  return null;
}

/** 返信の入れ子は、ここまで字下げする（それより深いものは同じ字下げで並べる） */
const MAX_INDENT = 3;
/** この深さより下の返信は、はじめはたたんで「返信 N 件を見る」にする */
const FOLD_DEPTH = 2;

type Row =
  | { type: "note"; event: NDKEvent; depth: number; role: "ancestor" | "focus" | "reply"; up?: boolean; down?: boolean }
  /** たたんだ返信（押すと開く） */
  | { type: "more"; parentId: string; count: number; depth: number }
  /** 根と返信先のあいだに、読み込めていない投稿がある */
  | { type: "gap" }
  /** 開いた投稿の流れに入らない、ほかの返信 */
  | { type: "others"; count: number; rootId: string };

const rowKey = (r: Row) =>
  r.type === "note" ? r.event.id : r.type === "more" ? `more:${r.parentId}` : r.type === "others" ? "others" : "gap";

/**
 * スレッドを 1 列に並べる。
 * - 開いた投稿までの流れ（根 → … → 返信先）を上に、アイコンどうしを線でつないで
 * - 開いた投稿の下に、それへの返信を入れ子で（深いものはたたむ）
 * - 流れに入らないほかの返信は、数だけを最後に出す
 */
function buildRows(events: NDKEvent[], rootId: string, focusId: string, expanded: Set<string>): Row[] {
  const byId = new Map<string, NDKEvent>();
  for (const e of events) byId.set(e.id, e);
  const focus = byId.get(focusId);
  if (!focus) return [];

  const parentOf = (e: NDKEvent): string | null => {
    if (e.id === rootId) return null;
    const p = getEventReplyId(e);
    // 親が見つからない返信は根に付ける
    return p && byId.has(p) ? p : byId.has(rootId) ? rootId : null;
  };

  // 開いた投稿までの流れ（古い順）
  const chain: NDKEvent[] = [];
  let gap = false;
  const seen = new Set<string>([focus.id]);
  for (let cur = parentOf(focus); cur && !seen.has(cur); ) {
    seen.add(cur);
    const e = byId.get(cur)!;
    chain.unshift(e);
    cur = parentOf(e);
  }
  // 返信先そのものが読めていない（根に付け直された）ときは、あいだに「…」を出す
  const directParent = focus.id === rootId ? null : getEventReplyId(focus);
  if (directParent && directParent !== chain.at(-1)?.id) gap = true;

  const children = new Map<string, NDKEvent[]>();
  for (const e of byId.values()) {
    const p = parentOf(e);
    if (!p) continue;
    const list = children.get(p) ?? [];
    list.push(e);
    children.set(p, list);
  }
  const kids = (id: string) => (children.get(id) ?? []).sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
  // 出した投稿と、たたんだ投稿（タグがおかしくて輪になっていても、同じ投稿は 1 回だけ）
  const covered = new Set<string>([...chain.map((e) => e.id), focus.id]);
  /** id の下にある返信をすべて（たたむときに数える）。輪になっていても止まる */
  const under = (id: string, seenUnder = new Set<string>()): string[] => {
    const out: string[] = [];
    for (const k of kids(id)) {
      if (covered.has(k.id) || seenUnder.has(k.id)) continue;
      seenUnder.add(k.id);
      out.push(k.id, ...under(k.id, seenUnder));
    }
    return out;
  };

  const rows: Row[] = [];
  chain.forEach((e, i) => rows.push({ type: "note", event: e, depth: 0, role: "ancestor", up: i > 0, down: !gap || i < chain.length - 1 }));
  if (gap) rows.push({ type: "gap" });
  rows.push({ type: "note", event: focus, depth: 0, role: "focus", up: chain.length > 0 && !gap });

  const walk = (id: string, depth: number) => {
    for (const k of kids(id)) {
      if (covered.has(k.id)) continue;
      covered.add(k.id);
      rows.push({ type: "note", event: k, depth, role: "reply" });
      if (depth >= FOLD_DEPTH && !expanded.has(k.id)) {
        const hidden = under(k.id);
        if (hidden.length === 0) continue;
        hidden.forEach((x) => covered.add(x));
        rows.push({ type: "more", parentId: k.id, count: hidden.length, depth: depth + 1 });
      } else walk(k.id, depth + 1);
    }
  };
  walk(focus.id, 1);

  // 流れにも、開いた投稿の下にも入らない返信の数
  if (focus.id !== rootId) {
    const others = [...byId.keys()].filter((id) => !covered.has(id) && id !== rootId).length;
    if (others > 0) rows.push({ type: "others", count: others, rootId });
  }
  return rows;
}

/** 根と返信先のあいだの、読み込めていない投稿 */
function GapRow() {
  return (
    <View className="flex-row items-center gap-[8px] px-[14px] py-[8px]">
      <View className="w-[44px] items-center gap-[3px]">
        {[0, 1, 2].map((i) => (
          <View key={i} className="h-[4px] w-[4px] rounded-full bg-sub" style={{ opacity: 0.5 }} />
        ))}
      </View>
      <Txt tone="sub" className="text-[12px]">
        あいだの返信を読み込めていません
      </Txt>
    </View>
  );
}

/** たたんだ返信を開く */
function MoreRow({ count, indent, onPress }: { count: number; indent: number; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`返信 ${count}件を見る`}
      onPress={onPress}
      className="flex-row items-center gap-[6px] py-[10px]"
      style={{ paddingLeft: 14 + indent + 14 }}
    >
      <Icon name="thread" size={16} tone="accent" />
      <Txt tone="accent" className="text-[13px] font-bold">
        返信 {count} 件を見る
      </Txt>
    </Pressable>
  );
}

/** 開いた投稿の流れに入らない、ほかの返信（根から開き直すと全部見える） */
function OthersRow({ count, rootId }: { count: number; rootId: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`このスレッドのほかの返信 ${count}件。最初の投稿から見る`}
      onPress={() => router.push(`/thread/${rootId}`)}
      className="mx-[14px] my-[10px] flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[14px] py-[12px]"
    >
      <Icon name="reply" size={16} tone="sub" />
      <Txt className="flex-1 text-[13px]">このスレッドのほかの返信 {count} 件</Txt>
      <Txt tone="accent" className="text-[12px] font-bold">
        最初から見る
      </Txt>
      <Icon name="chevron-right" size={14} tone="accent" />
    </Pressable>
  );
}

/** 一番下の「返信を書く」欄（押すと投稿作成へ）。読み取り専用のときは、押したら理由を知らせる */
function ReplyBar({ targetId, canSign }: { targetId: string; canSign: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="この投稿に返信する"
      accessibilityHint={canSign ? undefined : "署名方式でログインすると使えます"}
      onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: targetId } }) : explainReadonly}
      className="border-t border-line p-[10px]"
      style={canSign ? undefined : { opacity: 0.6 }}
    >
      <View className="h-[44px] flex-row items-center gap-[8px] rounded-full bg-chip px-[14px]">
        <Icon name="reply" size={18} tone="accent" />
        <Txt tone="sub" className="text-[14px]">
          返信する
        </Txt>
      </View>
    </Pressable>
  );
}

export default function ThreadScreen() {
  const { colors } = useTheme();
  const canSign = useCanSign();
  const visible = useMuteFilter();
  const listRef = useRef<FlashListRef<Row>>(null);
  // 行をスワイプしているあいだは縦にスクロールさせない
  const [scrollable, setScrollable] = useState(true);
  const scrolledTo = useRef<string | null>(null);
  const params = useLocalSearchParams<{ id: string }>();
  const focusId = idFromParam(params.id ?? "");
  // nevent1… で開いたときは、中のリレーの手がかりも使って取る
  const focusRef = focusId && /^(nostr:)?nevent1/.test(params.id ?? "") ? params.id!.replace(/^nostr:/, "") : focusId;
  // 「もう一度」で取り直す（key を変えて useNote を作り直す）
  const [retry, setRetry] = useState(0);
  const focus = useNote(focusId, focusRef ?? undefined, retry);
  const rootId = focus ? (getRootEventId(focus) ?? focus.id) : null;
  // 根の投稿は、root の e タグにあるリレーの手がかりと作者も使って取る
  const rootTag = focus?.tags.find((t) => t[0] === "e" && t[1] === rootId);
  const rootRef =
    rootId && rootTag && (rootTag[2] || rootTag[4])
      ? nip19.neventEncode({ id: rootId, relays: rootTag[2] ? [rootTag[2]] : [], author: rootTag[4] || undefined })
      : rootId;
  const root = useNote(rootId && rootId !== focus?.id ? rootId : null, rootRef ?? undefined);
  const rootEvent = rootId === focus?.id ? (focus ?? null) : (root ?? null);
  const me = useAccount((s) => s.pubkey);
  // 開いた投稿と根の投稿の反応の数（返信の分は一覧が数える）
  useEffect(() => {
    const ids = [focus?.id, rootEvent?.id].filter((x): x is string => !!x);
    if (ids.length > 0) watchStats(ids, me);
  }, [focus?.id, rootEvent?.id, me]);

  // 返信は時刻でさかのぼる一覧ではないので、まとめて取って全部出す
  const replies = useNoteFeed(rootId ? { kinds: [NDKKind.Text], "#e": [rootId] } : null, rootId ?? "none", undefined, {
    paged: false,
    limit: 500,
  });
  // 返信先（ひとつ上）が、根のタグの付いた返信の中にないこともあるので、それだけは直接取りに行く
  const parentId = focus && focus.id !== rootId ? getEventReplyId(focus) : null;
  const parent = useNote(parentId && parentId !== rootId ? parentId : null);
  // たたんだ返信のうち、開いたもの
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const rows = useMemo((): Row[] => {
    if (!focus || !rootId) return [];
    // ミュートした人の投稿は隠す（開いた投稿そのものは出す）
    const events = [rootEvent, parent, ...replies.events].filter((e): e is NDKEvent => !!e && visible(e));
    return buildRows([...events, focus], rootId, focus.id, expanded);
  }, [focus, rootEvent, parent, replies.events, rootId, visible, expanded]);

  // 返信を開いたときは、その投稿の位置までスクロールする（1 回だけ）
  const focusIndex = rows.findIndex((r) => r.type === "note" && r.role === "focus");
  useEffect(() => {
    if (!focusId || focusIndex <= 0 || scrolledTo.current === focusId) return;
    scrolledTo.current = focusId;
    const id = setTimeout(() => listRef.current?.scrollToIndex({ index: focusIndex, animated: false, viewPosition: 0.1 }), 120);
    return () => clearTimeout(id);
  }, [focusId, focusIndex]);

  return (
    <ScreenFrame>
      <Window title="スレッド" onClose={goBack}>
        <ScrollLock.Provider value={setScrollable}>
          <FlashList
            ref={listRef}
            scrollEnabled={scrollable}
            data={rows}
            keyExtractor={rowKey}
            getItemType={(r) => (r.type === "note" ? r.role : r.type)}
            // 流れの投稿どうし（線でつながる）のあいだには区切り線を引かない
            ItemSeparatorComponent={({ leadingItem }: { leadingItem?: Row }) =>
              leadingItem?.type === "note" && leadingItem.role === "ancestor" ? null : <DashedLine />
            }
            maintainVisibleContentPosition={{ disabled: true }}
            onEndReached={replies.loadMore}
            refreshControl={
              <RefreshControl refreshing={replies.refreshing} onRefresh={replies.refresh} tintColor={colors.accent} />
            }
            renderItem={({ item }) => {
              if (item.type === "gap") return <GapRow />;
              if (item.type === "others") return <OthersRow count={item.count} rootId={item.rootId} />;
              const indent = Math.max(0, Math.min(item.depth, MAX_INDENT) - 1) * 14;
              if (item.type === "more") {
                return (
                  <MoreRow
                    count={item.count}
                    indent={indent}
                    onPress={() => setExpanded((s) => new Set(s).add(item.parentId))}
                  />
                );
              }
              const isFocus = item.role === "focus";
              if (item.role === "reply" && item.depth > 1) {
                // 返信への返信は字下げして、左に細い線
                return (
                  <View style={{ paddingLeft: 14 + indent }}>
                    <View className="border-l-2 border-line">
                      <NoteRow event={item.event} hideReplyContext />
                    </View>
                  </View>
                );
              }
              return (
                <NoteRow
                  event={item.event}
                  highlight={isFocus}
                  focus={isFocus}
                  hideReplyContext={item.role !== "ancestor" || item.up}
                  link={item.up || item.down ? { up: item.up, down: item.down } : undefined}
                />
              );
            }}
            ListEmptyComponent={
              focusId === null ? (
                <EmptyState title="投稿が見つかりません" body="リンクの形が読み取れませんでした" />
              ) : focus === null ? (
                <EmptyState
                  title="投稿が見つかりません"
                  body="つないでいるリレーにこの投稿がないか、まだ届いていないのかもしれません"
                  action={{ label: "もう一度", icon: "repost", onPress: () => setRetry((n) => n + 1) }}
                />
              ) : (
                <View className="p-[12px]">
                  <Loading />
                </View>
              )
            }
            ListFooterComponent={
              rows.length > 0 && replies.eose && !rows.some((r) => (r.type === "note" && r.role === "reply") || r.type === "more") ? (
                <View className="p-[12px]">
                  <Txt tone="sub" className="text-[12px]">
                    この投稿への返信はまだありません
                  </Txt>
                </View>
              ) : null
            }
          />
        </ScrollLock.Provider>
        {focusId ? <ReplyBar targetId={focusId} canSign={canSign} /> : null}
      </Window>
    </ScreenFrame>
  );
}
