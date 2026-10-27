// けむりの「見た人」「見せた人」を下から出す一覧。名前はあとから読み込めても出るよう、行ごとに名前を読む
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { closeSheet, openSheet } from "@/components/overlay/ActionSheet";
import { Txt } from "@/components/Txt";
import { displayName, relativeTime } from "@/lib/format";

function Person({ pubkey, at, onOpen }: { pubkey: string; at?: number; onOpen?: () => void }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      onPress={() =>
        closeSheet(() => {
          onOpen?.();
          router.push(`/user/${pubkey}`);
        })
      }
      className="flex-row items-center gap-[10px] rounded-[14px] px-[8px] py-[7px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Avatar pubkey={pubkey} size={36} />
      <Txt className="flex-1 text-[14.5px] font-bold" numberOfLines={1}>
        {name}
      </Txt>
      {at ? (
        <Txt tone="sub" className="text-[11.5px]">
          {relativeTime(at)}
        </Txt>
      ) : null}
    </Pressable>
  );
}

/** onOpen：人を押してプロフィールへ移る前にすること（重ねて開いた画面を閉じるなど） */
export function openPeopleSheet(title: string, people: { pubkey: string; at?: number }[], empty: string, onOpen?: () => void) {
  openSheet({
    title,
    header:
      people.length === 0 ? (
        <Txt tone="sub" className="px-[8px] pb-[8px] text-[12.5px] leading-[19px]">
          {empty}
        </Txt>
      ) : (
        <ScrollView style={{ maxHeight: 420 }} bounces={false}>
          <View className="gap-[2px] pb-[6px]">
            {people.slice(0, 200).map((p) => (
              <Person key={p.pubkey} pubkey={p.pubkey} at={p.at} onOpen={onOpen} />
            ))}
          </View>
        </ScrollView>
      ),
    items: [],
  });
}
