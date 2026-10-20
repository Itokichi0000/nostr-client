import { NDKKind, getEventReplyId, getRootEventId, nip19, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEvent } from "@nostr-dev-kit/react";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef } from "react";
import { Pressable, RefreshControl, View } from "react-native";

import { Cursor, Loading } from "@/components/Cursor";
import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { NoteRow } from "@/components/note/NoteRow";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useCanSign } from "@/nostr/account";
import { useMuteFilter } from "@/nostr/mute";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useTheme } from "@/theme/ThemeProvider";
import { goBack } from "@/lib/nav";

const MAX_INDENT = 4;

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

type Row = { event: NDKEvent; depth: number };

/** 返信ツリーを、深さ付きの 1 列に並べる（古い順） */
function flattenThread(root: NDKEvent | null, replies: NDKEvent[], rootId: string): Row[] {
  const byId = new Map<string, NDKEvent>();
  if (root) byId.set(root.id, root);
  for (const e of replies) byId.set(e.id, e);

  const children = new Map<string, NDKEvent[]>();
  for (const e of byId.values()) {
    if (e.id === rootId) continue;
    const parent = getEventReplyId(e);
    // 親が見つからない返信は根に付ける
    const key = parent && byId.has(parent) ? parent : rootId;
    const list = children.get(key) ?? [];
    list.push(e);
    children.set(key, list);
  }

  const rows: Row[] = [];
  const walk = (id: string, depth: number) => {
    const kids = (children.get(id) ?? []).sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
    for (const k of kids) {
      rows.push({ event: k, depth });
      walk(k.id, depth + 1);
    }
  };
  if (root) rows.push({ event: root, depth: 0 });
  walk(rootId, root ? 1 : 0);
  return rows;
}

/** 一番下の「返信を書く」欄（押すと投稿作成へ） */
function ReplyBar({ targetId }: { targetId: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="この投稿に返信する"
      onPress={() => router.push({ pathname: "/compose", params: { reply: targetId } })}
      className="border-t-[3px] border-encre p-[10px]"
    >
      <View className="h-[44px] flex-row items-center gap-[8px] border-2 border-line bg-bg-lo px-[10px]">
        <Icon name="reply" size={16} tone="encre" />
        <Txt tone="dim" className="text-[14px]">
          reply
          <Cursor tone="dim" className="text-[14px]" />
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
  const scrolledTo = useRef<string | null>(null);
  const params = useLocalSearchParams<{ id: string }>();
  const focusId = idFromParam(params.id ?? "");
  const focus = useEvent(focusId ?? false);
  const rootId = focus ? (getRootEventId(focus) ?? focus.id) : null;
  const root = useEvent(rootId && rootId !== focus?.id ? rootId : false);
  const rootEvent = rootId === focus?.id ? (focus ?? null) : (root ?? null);

  const replies = useNoteFeed(rootId ? { kinds: [NDKKind.Text], "#e": [rootId] } : null, rootId ?? "none");
  const rows = useMemo(() => {
    if (!rootId) return focus ? [{ event: focus, depth: 0 }] : [];
    const list = flattenThread(rootEvent, replies.events, rootId);
    // 根がまだ届いていなくても、開いた投稿は必ず出す
    if (focus && !list.some((r) => r.event.id === focus.id)) list.unshift({ event: focus, depth: 0 });
    // ミュートした人の返信は隠す（開いた投稿そのものは出す）
    return list.filter((r) => r.event.id === focusId || visible(r.event));
  }, [focus, focusId, rootEvent, replies.events, rootId, visible]);

  // 返信を開いたときは、その投稿の位置までスクロールする（1 回だけ）
  const focusIndex = rows.findIndex((r) => r.event.id === focusId);
  useEffect(() => {
    if (!focusId || focusIndex <= 0 || scrolledTo.current === focusId) return;
    scrolledTo.current = focusId;
    const id = setTimeout(() => listRef.current?.scrollToIndex({ index: focusIndex, animated: false, viewPosition: 0.1 }), 120);
    return () => clearTimeout(id);
  }, [focusId, focusIndex]);

  return (
    <ScreenFrame>
      <PathBar path={["home.feed", "thread"]} back="戻る" />
      <Window title="thread.log" onClose={goBack} status={`↩ ${Math.max(0, rows.length - 1)} replies`}>
        <FlashList
          ref={listRef}
          data={rows}
          keyExtractor={(r) => r.event.id}
          ItemSeparatorComponent={DashedLine}
          maintainVisibleContentPosition={{ disabled: true }}
          onEndReached={replies.loadMore}
          refreshControl={
            <RefreshControl refreshing={replies.refreshing} onRefresh={replies.refresh} tintColor={colors.encre} />
          }
          renderItem={({ item }) => {
            const indent = Math.min(item.depth, MAX_INDENT) * 12;
            const isFocus = item.event.id === focusId;
            return (
              <View style={{ paddingLeft: indent }}>
                <View className={item.depth > 0 ? "border-l-2 border-line" : ""}>
                  <NoteRow event={item.event} highlight={isFocus} focus={isFocus} hideReplyContext={item.depth > 0} />
                </View>
              </View>
            );
          }}
          ListEmptyComponent={
            <View className="p-[12px]">
              {focusId === null || focus === null ? (
                <Txt tone="dim" className="text-[12px]">
                  [ 投稿が見つかりません ]
                </Txt>
              ) : (
                <Loading />
              )}
            </View>
          }
          ListFooterComponent={
            rows.length > 0 && replies.eose && rows.length === 1 ? (
              <View className="p-[12px]">
                <Txt tone="dim" className="text-[12px]">
                  返信はまだありません
                </Txt>
              </View>
            ) : null
          }
        />
        {canSign && focusId ? <ReplyBar targetId={focusId} /> : null}
      </Window>
    </ScreenFrame>
  );
}
