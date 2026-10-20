import { useProfileValue } from "@nostr-dev-kit/react";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router, useFocusEffect, useScrollToTop } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { DashedLine } from "@/components/DashedLine";
import { Heading } from "@/components/Heading";
import { PathBar } from "@/components/PathBar";
import { Tag } from "@/components/Tag";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { NoteContent } from "@/components/note/NoteContent";
import { ReactionGlyph } from "@/components/note/NoteRow";
import { clockTime, displayName, formatNumber, snippet } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import {
  markAlertsSeen,
  refreshAlerts,
  useAlertsStore,
  useNewAlertCount,
  type AlertItem,
  type AlertType,
} from "@/nostr/alerts";
import { useNote } from "@/nostr/eventCache";
import { useTheme } from "@/theme/ThemeProvider";

type Filter = "all" | "like" | "reply" | "zap";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "ALL" },
  { id: "like", label: "LIKE" },
  { id: "reply", label: "REPLY" },
  { id: "zap", label: "ZAP" },
];

const TAG_LABEL: Record<AlertType, string> = {
  zap: "ZAP",
  like: "LIKE",
  reply: "REPLY",
  repost: "REPOST",
  mention: "MENTION",
  quote: "QUOTE",
};

function Name({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <Txt tone="encre" onPress={() => router.push(`/user/${pubkey}`)} accessibilityRole="link">
      {displayName(profile, pubkey)}
    </Txt>
  );
}

/** 反応された自分の投稿の冒頭 */
function TargetQuote({ id }: { id?: string }) {
  const note = useNote(id);
  if (!id || !note) return null;
  return (
    <Txt tone="dim" className="text-[12px]" numberOfLines={1}>
      「{snippet(note.content)}」
    </Txt>
  );
}

function Actors({ actors, verb }: { actors: string[]; verb: string }) {
  const shown = actors.slice(0, 2);
  const rest = actors.length - shown.length;
  return (
    <Txt className="text-[14px] leading-[22px]">
      {shown.map((p, i) => (
        <Txt key={p}>
          {i > 0 ? "、" : ""}
          <Name pubkey={p} />
        </Txt>
      ))}
      {rest > 0 ? ` ほか${rest}人` : ""}
      {verb}
    </Txt>
  );
}

function AlertRow({ item, unread }: { item: AlertItem; unread: boolean }) {
  const { colors } = useTheme();
  const label = item.type === "like" && item.actors.length > 1 ? `LIKE ×${item.actors.length}` : TAG_LABEL[item.type];

  return (
    <Pressable
      // 投稿へのものはスレッドへ、プロフィールへの Zap など投稿がないものは相手のプロフィールへ
      onPress={() => router.push(item.openId ? `/thread/${item.openId}` : `/user/${item.actors[0]}`)}
      className={`w-full gap-[4px] px-[12px] py-[10px] ${unread ? "bg-grid" : ""}`}
      accessibilityLabel={`${unread ? "未読、" : ""}${label}`}
    >
      <View className="flex-row items-center gap-[8px]">
        <Tag kind={item.type} label={label} />
        <Txt tone="dim" className="flex-1 text-[11px]">
          {clockTime(item.createdAt)}
        </Txt>
        <View className="flex-row gap-[3px]">
          {item.actors.slice(0, 4).map((p) => (
            <Avatar key={p} pubkey={p} size={20} />
          ))}
        </View>
      </View>
      {item.type === "zap" ? (
        <>
          <Txt className="text-[14px] leading-[22px]">
            <Name pubkey={item.actors[0]} /> から{" "}
            <Txt
              pixel
              tone="encre"
              className="text-[24px]"
              style={{ textShadowColor: colors.rouille, textShadowOffset: { width: 2, height: 2 }, textShadowRadius: 0 }}
            >
              {formatNumber(item.sats ?? 0)}
            </Txt>{" "}
            sats
          </Txt>
          {item.text ? (
            <Txt tone="dim" className="text-[12px]">
              「{item.text}」
            </Txt>
          ) : (
            <TargetQuote id={item.targetId} />
          )}
        </>
      ) : item.type === "like" ? (
        <>
          <View className="flex-row flex-wrap items-center gap-[6px]">
            <Actors actors={item.actors} verb={item.reactions ? " がリアクション" : " がいいね"} />
            {item.reactions?.slice(0, 6).map((r) => (
              <ReactionGlyph key={r.label} label={r.label} url={r.url} size={18} />
            ))}
          </View>
          <TargetQuote id={item.targetId} />
        </>
      ) : item.type === "repost" ? (
        <>
          <Actors actors={item.actors} verb=" がリポスト" />
          <TargetQuote id={item.targetId} />
        </>
      ) : (
        <>
          <Txt className="text-[14px] leading-[22px]">
            <Name pubkey={item.actors[0]} />
            {item.type === "quote" ? " が引用：" : "："}
          </Txt>
          <NoteContent event={{ content: item.text ?? "", tags: item.tags ?? [] }} numberOfLines={3} />
          {item.type === "quote" ? <TargetQuote id={item.targetId} /> : null}
        </>
      )}
    </Pressable>
  );
}

export default function AlertsScreen() {
  const items = useAlertsStore((s) => s.items);
  const lastSeen = useAlertsStore((s) => s.lastSeen);
  const ready = useAlertsStore((s) => s.ready);
  const newCount = useNewAlertCount();
  const muted = usePrefs((s) => s.mutedPubkeys);
  const [filter, setFilter] = useState<Filter>("all");
  const { colors } = useTheme();
  const listRef = useRef<FlashListRef<AlertItem>>(null);
  // 引っぱって更新したときだけくるくるを出す（開いた直後の読み込みでは出さない）
  const [pulled, setPulled] = useState(false);
  useScrollToTop(listRef);
  // 開いた時点の既読位置で色分けし、見終わったら既読にする
  const [seenAtOpen, setSeenAtOpen] = useState(lastSeen);

  useFocusEffect(
    useCallback(() => {
      setSeenAtOpen(useAlertsStore.getState().lastSeen);
      return () => markAlertsSeen();
    }, []),
  );

  const list = useMemo(
    () =>
      Object.values(items)
        .filter((i) => !i.actors.every((a) => muted.includes(a)))
        .filter((i) =>
          filter === "all" ? true : filter === "reply" ? i.type === "reply" || i.type === "mention" || i.type === "quote" : i.type === filter,
        )
        .sort((a, b) => b.createdAt - a.createdAt),
    [items, filter, muted],
  );

  return (
    <View className="flex-1">
      <PathBar path={["alerts.log"]} back="Feed" />
      <Window title="alerts.log" status={`⚡ ${newCount} new`}>
        <Heading title="Alerts" sub="通知" />
        <View className="flex-row gap-[6px] px-[12px] pb-[10px]">
          {FILTERS.map((f) => (
            <Button
              key={f.id}
              label={f.label}
              size="sm"
              variant={filter === f.id ? "selected" : "outline"}
              accessibilityState={{ selected: filter === f.id }}
              onPress={() => setFilter(f.id)}
            />
          ))}
        </View>
        <DashedLine />
        <FlashList
          ref={listRef}
          data={list}
          maintainVisibleContentPosition={{ disabled: true }}
          refreshControl={
            <RefreshControl
              refreshing={pulled && !ready}
              onRefresh={() => {
                setPulled(true);
                refreshAlerts();
              }}
              tintColor={colors.encre}
            />
          }
          keyExtractor={(i) => i.key}
          renderItem={({ item }) => <AlertRow item={item} unread={item.createdAt > seenAtOpen} />}
          ItemSeparatorComponent={DashedLine}
          ListEmptyComponent={
            <View className="p-[12px]">
              {ready ? (
                <Txt tone="dim" className="text-[12px]">
                  通知はまだありません
                </Txt>
              ) : (
                <Loading />
              )}
            </View>
          }
        />
      </Window>
    </View>
  );
}
