// のろし（ストーリー）の列：ホームの上に、この 24 時間に写真を上げた人のアイコンを並べる。
// 見ていない写真がある人は炎の色の輪、見終わった人は灰色の輪。押すと StoryViewer で写真をめくる
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { useDeleted } from "@/nostr/hidden";
import { useMutedPubkeys } from "@/nostr/mute";
import { STORY_HOURS, useStoriesStore, type StoryPost } from "@/nostr/stories";
import { useSeenMap } from "@/nostr/storySeen";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar } from "../Avatar";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { StoryViewer } from "./StoryViewer";

export type StoryGroup = {
  pubkey: string;
  /** 古い順（めくる順） */
  posts: StoryPost[];
  newest: number;
  unseen: boolean;
};

/** 並べる人：自分を先頭に、見ていない人を新しい順、そのあと見終わった人を新しい順 */
export function useStoryGroups(): StoryGroup[] {
  const me = useAccount((s) => s.pubkey);
  const byPubkey = useStoriesStore((s) => s.byPubkey);
  const muted = useMutedPubkeys();
  const deleted = useDeleted((s) => s.ids);
  const seen = useSeenMap(me);
  const now = useNow();
  return useMemo(() => {
    const since = now - STORY_HOURS * 3600;
    const groups: StoryGroup[] = [];
    for (const [pubkey, list] of Object.entries(byPubkey)) {
      if (muted.has(pubkey)) continue;
      const posts = list.filter((p) => p.at >= since && !deleted[p.id]).sort((a, b) => a.at - b.at);
      if (posts.length === 0) continue;
      const newest = posts[posts.length - 1].at;
      groups.push({ pubkey, posts, newest, unseen: pubkey !== me && newest > (seen[pubkey] ?? 0) });
    }
    const rank = (g: StoryGroup) => (g.pubkey === me ? 0 : g.unseen ? 1 : 2);
    return groups.sort((a, b) => rank(a) - rank(b) || b.newest - a.newest);
  }, [byPubkey, muted, deleted, seen, now, me]);
}

const RING = 64;

const Bubble = memo(function Bubble({ group, mine, onPress }: { group: StoryGroup; mine: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const profile = useProfileValue(group.pubkey);
  const name = mine ? "自分" : displayName(profile, group.pubkey);
  const photos = group.posts.reduce((n, p) => n + p.images.length, 0);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}ののろし、写真 ${photos} 枚${group.unseen ? "、まだ見ていません" : ""}`}
      onPress={onPress}
      className="w-[70px] items-center gap-[4px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
    >
      <View
        style={{
          width: RING,
          height: RING,
          borderRadius: RING / 2,
          padding: 2.5,
          borderWidth: 2.5,
          borderColor: group.unseen ? colors.accent : colors.line,
          boxShadow: group.unseen ? `0 2px 10px ${colors.accent}55` : undefined,
        }}
      >
        <Avatar pubkey={group.pubkey} size={RING - 10} />
      </View>
      {group.unseen ? (
        // 見ていない写真がある人：右下に小さな炎
        <View
          className="absolute h-[20px] w-[20px] items-center justify-center rounded-full bg-accent"
          style={{ top: RING - 20, left: (70 - RING) / 2 + RING - 20, borderWidth: 2, borderColor: colors.panel }}
        >
          <Icon name="flame" size={11} color={colors.panel} weight={2.4} />
        </View>
      ) : null}
      <Txt tone={group.unseen ? "fg" : "sub"} className="w-[70px] text-center text-[11px]" numberOfLines={1}>
        {name}
      </Txt>
    </Pressable>
  );
});

/** 自分の写真がまだないとき：先頭の「自分」。押すと投稿画面（写真を添えて上げると、ここに並ぶ） */
function AddBubble({ me }: { me: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="写真を上げる（のろしに並びます）"
      onPress={() => {
        feedback.tap();
        router.push("/compose");
      }}
      className="w-[70px] items-center gap-[4px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
    >
      <View style={{ width: RING, height: RING, borderRadius: RING / 2, padding: 2.5, borderWidth: 2.5, borderColor: colors.line }}>
        <Avatar pubkey={me} size={RING - 10} />
      </View>
      <View
        className="absolute h-[20px] w-[20px] items-center justify-center rounded-full bg-accent"
        style={{ top: RING - 20, left: (70 - RING) / 2 + RING - 20, borderWidth: 2, borderColor: colors.panel }}
      >
        <Icon name="plus" size={12} color={colors.panel} weight={2.6} />
      </View>
      <Txt tone="sub" className="w-[70px] text-center text-[11px]" numberOfLines={1}>
        写真を上げる
      </Txt>
    </Pressable>
  );
}

export function Stories() {
  const me = useAccount((s) => s.pubkey);
  const groups = useStoryGroups();
  const seen = useSeenMap(me);
  // 開いたときの並びを止めておく（見たそばから並びが変わって、めくる順がずれないように）
  const [open, setOpen] = useState<{ groups: StoryGroup[]; seenAt: Record<string, number>; start: number } | null>(null);
  const close = useCallback(() => setOpen(null), []);
  if (!me) return null;
  const hasMine = groups.some((g) => g.pubkey === me);
  const hasOthers = groups.some((g) => g.pubkey !== me);
  return (
    <View className="gap-[6px] pb-[8px] pt-[4px]">
      <View className="flex-row items-center gap-[6px] px-[14px]">
        <Icon name="flame" size={14} tone="accent" />
        <Txt round className="text-[13px]">
          のろし
        </Txt>
        <Txt tone="sub" className="text-[11.5px]">
          フォローの人の写真・{STORY_HOURS} 時間
        </Txt>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 4, paddingHorizontal: 8, alignItems: "center" }}
      >
        {hasMine ? null : <AddBubble me={me} />}
        {groups.map((g, i) => (
          <Bubble
            key={g.pubkey}
            group={g}
            mine={g.pubkey === me}
            onPress={() => {
              feedback.tap();
              setOpen({ groups, seenAt: { ...seen }, start: i });
            }}
          />
        ))}
        {hasOthers ? null : (
          // まだ誰も写真を上げていないとき（列があることと、何が並ぶかがわかるように）
          <Txt tone="sub" className="ml-[6px] w-[220px] pb-[18px] text-[11.5px] leading-[17px]">
            フォローの人が写真つきの投稿をすると、ここに並びます
          </Txt>
        )}
      </ScrollView>
      {open ? <StoryViewer groups={open.groups} seenAt={open.seenAt} start={open.start} onClose={close} /> : null}
    </View>
  );
}
