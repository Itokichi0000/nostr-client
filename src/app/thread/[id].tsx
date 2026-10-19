import { NDKKind, getEventReplyId, getRootEventId, nip19, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEvent } from "@nostr-dev-kit/react";
import { FlashList } from "@shopify/flash-list";
import { useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { View } from "react-native";

import { DashedLine } from "@/components/DashedLine";
import { NoteRow } from "@/components/note/NoteRow";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useNoteFeed } from "@/nostr/useNoteFeed";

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

export default function ThreadScreen() {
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
    return list;
  }, [focus, rootEvent, replies.events, rootId]);

  return (
    <ScreenFrame>
      <PathBar path={["home.feed", "thread"]} back="戻る" />
      <Window title="thread.log" status={`↩ ${Math.max(0, rows.length - 1)} replies`}>
        <FlashList
          data={rows}
          keyExtractor={(r) => r.event.id}
          ItemSeparatorComponent={DashedLine}
          onEndReached={replies.loadMore}
          renderItem={({ item }) => {
            const indent = Math.min(item.depth, MAX_INDENT) * 12;
            return (
              <View style={{ paddingLeft: indent }}>
                <View className={item.depth > 0 ? "border-l-2 border-line" : ""}>
                  <NoteRow event={item.event} highlight={item.event.id === focusId} />
                </View>
              </View>
            );
          }}
          ListEmptyComponent={
            <View className="p-[12px]">
              <Txt tone="dim" className="text-[12px]">
                {focusId === null || focus === null ? "[ 投稿が見つかりません ]" : "> loading_"}
              </Txt>
            </View>
          }
        />
      </Window>
    </ScreenFrame>
  );
}
