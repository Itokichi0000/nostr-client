// ホームの上のけむり（ストーリー）の列。フォローの人のけむりと、親しい友達だけのけむり。
// まだ見ていないけむりのある人は、アイコンのまわりがオレンジに灯る
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useEffect, useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { useAccount, useCanSign } from "@/nostr/account";
import { useStoryRings, watchPublicStories, type StoryRing } from "@/nostr/stories";
import { useTheme } from "@/theme/ThemeProvider";

const SIZE = 54;

const Ring = memo(function Ring({ ring, mine }: { ring: StoryRing; mine: boolean }) {
  const { colors } = useTheme();
  const profile = useProfileValue(ring.pubkey);
  const name = mine ? "あなた" : displayName(profile, ring.pubkey);
  const color = ring.unseen ? (ring.close ? colors.hot : colors.accent) : colors.line;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} のけむり ${ring.stories.length} 件${ring.unseen ? "（まだ見ていない）" : ""}${ring.close ? "（親しい友達だけ）" : ""}`}
      onPress={() => {
        feedback.tap();
        router.push(`/story/${ring.pubkey}`);
      }}
      className="w-[64px] items-center gap-[4px]"
    >
      <View style={{ padding: 2.5, borderRadius: SIZE, borderWidth: 2.5, borderColor: color }}>
        <Avatar pubkey={ring.pubkey} size={SIZE - 10} />
      </View>
      {ring.close ? (
        <View className="absolute right-[4px] top-[36px] h-[18px] w-[18px] items-center justify-center rounded-full bg-hot">
          <Icon name="heart-filled" size={10} tone="panel" />
        </View>
      ) : null}
      <Txt tone={ring.unseen ? "fg" : "sub"} className="text-[11px]" numberOfLines={1}>
        {name}
      </Txt>
    </Pressable>
  );
});

function NewStory() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="けむりを上げる"
      onPress={() => {
        feedback.tap();
        router.push("/story-new");
      }}
      className="w-[64px] items-center gap-[4px]"
    >
      <View className="items-center justify-center rounded-full bg-soft" style={{ width: SIZE, height: SIZE, borderWidth: 2, borderStyle: "dashed", borderColor: "rgba(255,122,47,0.55)" }}>
        <Icon name="plus" size={22} tone="accent" />
      </View>
      <Txt tone="accent" className="text-[11px] font-bold" numberOfLines={1}>
        けむり
      </Txt>
    </Pressable>
  );
}

/** フォローの人（follows）のけむりを読み、列にする。だれもいなくて自分も上げられないなら何も出さない */
export function StoriesBar({ follows }: { follows: Set<string> }) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const authors = useMemo(() => [...new Set([...(me ? [me] : []), ...follows])], [follows, me]);
  const authorsKey = authors.join(",");
  useEffect(() => watchPublicStories(authorsKey ? authorsKey.split(",") : []), [authorsKey]);
  const set = useMemo(() => new Set(authors), [authors]);
  const rings = useStoryRings(set).slice(0, 40);
  if (rings.length === 0 && !canSign) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 4, paddingHorizontal: 10, paddingTop: 4, paddingBottom: 10 }}
      accessibilityLabel="けむり（24 時間で消えるストーリー）"
    >
      {canSign ? <NewStory /> : null}
      {rings.map((r) => (
        <Ring key={r.pubkey} ring={r} mine={r.pubkey === me} />
      ))}
    </ScrollView>
  );
}
