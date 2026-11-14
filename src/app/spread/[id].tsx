import { useProfileValue } from "@nostr-dev-kit/react";
import { FlashList } from "@shopify/flash-list";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { PersonRow } from "@/components/PersonRow";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { MAX_DRAWN, SpreadSky } from "@/components/SpreadSky";
import { Tag } from "@/components/Tag";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useNow } from "@/lib/clock";
import { displayName, formatNumber, relativeTime, snippet } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { ListGuard } from "@/components/ListGuard";
import { useNote } from "@/nostr/eventCache";
import { useSpread, type SpreadNode } from "@/nostr/spread";
import { t } from "@/i18n";

/** 継いだ人の補足：いつ・誰から（推しはかったもの） */
function FromLine({ node, nodes }: { node: SpreadNode; nodes: SpreadNode[] }) {
  const now = useNow();
  const parent = node.parent === null ? null : nodes[node.parent];
  const profile = useProfileValue(parent?.pubkey);
  const from = !parent
    ? ""
    : !node.known
      ? t("つながり不明")
      : parent.kind === "author"
        ? t("作者から")
        : t("{name} から", { name: displayName(profile, parent.pubkey) });
  return (
    <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
      {relativeTime(node.at, now) + t("・") + from}
      {node.depth > 1 ? t("（{n} 段目）", { n: node.depth }) : ""}
    </Txt>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View className="flex-1 items-center gap-[2px] rounded-[14px] bg-chip px-[6px] py-[8px]">
      <Txt round tone="accent" className="text-[20px]">
        {value}
      </Txt>
      <Txt tone="sub" className="text-center text-[11px]">
        {label}
      </Txt>
    </View>
  );
}

/** のろしの広がり：投稿がリポスト・引用で誰から誰へ伝わったか */
export default function SpreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { width } = useWindowDimensions();
  const note = useNote(id);
  const { nodes, loading } = useSpread(note);
  const [replay, setReplay] = useState(0);
  const carriers = nodes.slice(1);

  const stats = useMemo(() => {
    const start = nodes[0]?.at ?? 0;
    return {
      people: carriers.length,
      depth: Math.max(0, ...carriers.map((n) => n.depth)),
      firstHour: carriers.filter((n) => n.at - start <= 3600).length,
    };
  }, [nodes, carriers]);

  return (
    <ScreenFrame>
      <Window title={t("のろしの広がり")} onClose={goBack}>
        <ListGuard>
          <FlashList
            maxItemsInRecyclePool={RECYCLE_POOL}
            data={carriers}
            keyExtractor={(n) => n.pubkey}
            ItemSeparatorComponent={DashedLine}
            ListHeaderComponent={
              <View>
                {note ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("元の投稿を開く")}
                    onPress={() => router.push(`/thread/${note.id}`)}
                    className="flex-row items-center gap-[8px] px-[14px] py-[10px]"
                  >
                    <Icon name="flame" size={16} tone="accent" />
                    <Txt className="flex-1 text-[13px]" numberOfLines={2}>
                      {snippet(note.content, 60) || t("（本文なし）")}
                    </Txt>
                    <Icon name="chevron-right" size={16} tone="sub" />
                  </Pressable>
                ) : null}
                {nodes.length > 0 ? <SpreadSky nodes={nodes} minWidth={width} replay={replay} /> : null}
                <View className="gap-[10px] px-[14px] py-[12px]">
                  <View className="flex-row gap-[8px]">
                    <Stat value={formatNumber(stats.people)} label={t("人が継いだ")} />
                    <Stat value={`${stats.depth}`} label={t("段先まで届いた")} />
                    <Stat value={formatNumber(stats.firstHour)} label={t("人が 1 時間以内に")} />
                  </View>
                  <View className="flex-row items-center gap-[8px]">
                    <Txt tone="sub" className="flex-1 text-[11px] leading-[17px]">
                      {t("Nostr のリポストには「どこで見たか」が書かれていないので、フォローのつながりから推しはかっています。点線は、作者も前に継いだ人もフォローしていない人です。")}
                      {carriers.length + 1 > MAX_DRAWN ? t("絵には先に継いだ {n} 人まで描いています。", { n: MAX_DRAWN - 1 }) : ""}
                    </Txt>
                    {carriers.length > 0 ? <Button icon="flame" label={t("もう一度")} size="sm" onPress={() => setReplay((r) => r + 1)} /> : null}
                  </View>
                </View>
                <DashedLine />
              </View>
            }
            renderItem={({ item }) => (
              <PersonRow
                pubkey={item.pubkey}
                sub={<FromLine node={item} nodes={nodes} />}
                right={
                  item.kind === "quote" && item.eventId ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={t("引用した投稿を開く")} hitSlop={8} onPress={() => router.push(`/thread/${item.eventId}`)}>
                      <Tag kind="quote" label={t("引用")} />
                    </Pressable>
                  ) : (
                    <Icon name="repost" size={16} tone="sub" />
                  )
                }
              />
            )}
            ListEmptyComponent={
              note === null ? (
                <EmptyState title={t("投稿が見つかりません")} body={t("つないでいるリレーにこの投稿がないのかもしれません")} />
              ) : loading || note === undefined ? (
                <View className="p-[14px]">
                  <Loading />
                </View>
              ) : (
                <View className="p-[14px]">
                  <Txt tone="sub" className="text-[12px]">
                    {t("まだ誰も継いでいません。リポスト・引用されると、ここに狼煙が灯ります")}
                  </Txt>
                </View>
              )
            }
            ListFooterComponent={
              carriers.length > 0 && loading ? (
                <View className="p-[14px]">
                  <Loading label={t("つながりを調べています")} />
                </View>
              ) : null
            }
          />
        </ListGuard>
      </Window>
    </ScreenFrame>
  );
}
