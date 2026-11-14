// 会話マップ：スレッドを木の形で見る。だれの発言から、だれが、どこへ枝分かれしたか。押すとその投稿へ
import { NDKKind, getEventReplyId, getRootEventId, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { Avatar } from "@/components/Avatar";
import { Loading } from "@/components/Cursor";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { displayName, snippet } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useNote } from "@/nostr/eventCache";
import { useDeleted } from "@/nostr/hidden";
import { useMuteFilter } from "@/nostr/mute";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

const COL = 64;
const ROW = 92;
const NODE = 38;
const PAD = 24;

type Node = { event: NDKEvent; depth: number; x: number; children: Node[] };

/** 木を作り、葉から順に横の位置を決める（親は子のまんなか） */
function layout(root: NDKEvent, replies: NDKEvent[]): { nodes: Node[]; width: number; height: number } {
  const byId = new Map<string, NDKEvent>([[root.id, root]]);
  for (const e of replies) byId.set(e.id, e);
  const kids = new Map<string, NDKEvent[]>();
  for (const e of byId.values()) {
    if (e.id === root.id) continue;
    const p = getEventReplyId(e);
    const key = p && byId.has(p) ? p : root.id;
    kids.set(key, [...(kids.get(key) ?? []), e]);
  }
  let leaf = 0;
  let maxDepth = 0;
  const all: Node[] = [];
  const build = (e: NDKEvent, depth: number): Node => {
    maxDepth = Math.max(maxDepth, depth);
    const children = (kids.get(e.id) ?? []).sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)).map((k) => build(k, depth + 1));
    const x = children.length === 0 ? leaf++ : (children[0].x + children[children.length - 1].x) / 2;
    const n = { event: e, depth, x, children };
    all.push(n);
    return n;
  };
  build(root, 0);
  return { nodes: all, width: Math.max(1, leaf) * COL + PAD * 2, height: (maxDepth + 1) * ROW + PAD * 2 };
}

const pos = (n: Node) => ({ cx: PAD + n.x * COL + COL / 2, cy: PAD + n.depth * ROW + NODE / 2 });

const MapNode = memo(function MapNode({ node, focus }: { node: Node; focus: boolean }) {
  const profile = useProfileValue(node.event.pubkey);
  const { cx, cy } = pos(node);
  const name = displayName(profile, node.event.pubkey);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("{name}：{text}", { name, text: snippet(node.event.content, 40) })}
      onPress={() => router.push(`/thread/${node.event.id}`)}
      style={{ position: "absolute", left: cx - COL / 2, top: cy - NODE / 2, width: COL, alignItems: "center", gap: 3 }}
    >
      <Avatar pubkey={node.event.pubkey} size={NODE} border={focus ? "accent" : node.depth === 0 ? "hot" : "line"} />
      <Txt tone="sub" className="text-center text-[10px] leading-[13px]" numberOfLines={2} style={{ width: COL - 6 }}>
        {snippet(node.event.content, 14)}
      </Txt>
    </Pressable>
  );
});

export default function ConversationMap() {
  const { colors } = useTheme();
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const visible = useMuteFilter();
  const focus = useNote(id);
  const rootId = focus ? (getRootEventId(focus) ?? focus.id) : null;
  const root = useNote(rootId && rootId !== focus?.id ? rootId : null);
  const rootEvent = rootId === focus?.id ? focus : root;
  const replies = useNoteFeed(rootId ? { kinds: [NDKKind.Text], "#e": [rootId] } : null, `map:${rootId ?? "none"}`, undefined, { paged: false, limit: 500 });
  // 人のアイコンと発言を並べるので、署名を確かめた返信だけ（隠した投稿も入れない）
  const verifiedReplies = useVerifiedOnly(replies.events);
  const deleted = useDeleted((s) => s.ids);
  const tree = useMemo(
    () => (rootEvent ? layout(rootEvent, verifiedReplies.filter((e) => visible(e) && !deleted[e.id])) : null),
    [rootEvent, verifiedReplies, visible, deleted],
  );
  const people = useMemo(() => new Set(tree?.nodes.map((n) => n.event.pubkey)).size, [tree]);

  return (
    <ScreenFrame>
      <Window title={t("会話マップ")} onClose={goBack}>
        {!tree ? (
          <View className="p-[16px]">
            <Loading />
          </View>
        ) : (
          <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
            <Txt tone="sub" className="px-[16px] pt-[12px] text-[12.5px]">
              {t("{posts} の発言 · {people} 人 · いちばん深いところまで {depth} 段。押すとその投稿へ", { posts: tree.nodes.length, people, depth: Math.max(...tree.nodes.map((n) => n.depth)) })}
            </Txt>
            <ScrollView scrollsToTop={false} horizontal contentContainerStyle={{ minWidth: "100%" }}>
              <View style={{ width: tree.width, height: tree.height }} accessibilityLabel={t("会話の木")}>
                <Svg width={tree.width} height={tree.height} style={{ position: "absolute" }}>
                  {tree.nodes.flatMap((n) =>
                    n.children.map((c) => {
                      const a = pos(n);
                      const b = pos(c);
                      const midY = (a.cy + b.cy) / 2;
                      return (
                        <Path
                          key={c.event.id}
                          d={`M${a.cx} ${a.cy + NODE / 2} C${a.cx} ${midY} ${b.cx} ${midY} ${b.cx} ${b.cy - NODE / 2}`}
                          stroke={c.event.pubkey === n.event.pubkey ? colors.line : colors.accent}
                          strokeOpacity={0.6}
                          strokeWidth={2}
                          fill="none"
                        />
                      );
                    }),
                  )}
                </Svg>
                {tree.nodes.map((n) => (
                  <MapNode key={n.event.id} node={n} focus={n.event.id === id} />
                ))}
              </View>
            </ScrollView>
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
