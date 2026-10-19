import { NDKKind } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import type { ReactNode } from "react";
import { View } from "react-native";

import { displayName, npubOf } from "@/lib/format";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { DashedLine } from "./DashedLine";
import { NoteList } from "./NoteList";
import { Txt } from "./Txt";

function ProfileHeader({ pubkey, actions, heading }: { pubkey: string; actions?: ReactNode; heading?: ReactNode }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const npub = npubOf(pubkey);
  const picture = typeof profile?.picture === "string" ? profile.picture : undefined;

  return (
    <View>
      {heading}
      <View className="gap-[10px] px-[12px] pb-[12px] pt-[4px]">
        <View className="flex-row items-center gap-[12px]">
          <View className="h-[56px] w-[56px] items-center justify-center border-2 border-encre bg-grid">
            {picture ? (
              <Image source={picture} style={{ width: 52, height: 52 }} contentFit="cover" transition={0} />
            ) : (
              <Txt pixel tone="encre" className="text-[32px]">
                ₿
              </Txt>
            )}
          </View>
          <View className="flex-1 gap-[2px]">
            <Txt tone="encre" className="text-[18px]" numberOfLines={1}>
              {name}
            </Txt>
            {profile?.nip05 ? (
              <Txt tone="dim" className="text-[12px]" numberOfLines={1}>
                {String(profile.nip05)}
              </Txt>
            ) : null}
            <Txt tone="dim" className="text-[11px]" numberOfLines={1} ellipsizeMode="middle" selectable>
              {npub}
            </Txt>
          </View>
        </View>
        {profile?.about ? (
          <Txt className="text-[13px] leading-[21px]" selectable>
            {String(profile.about)}
          </Txt>
        ) : null}
        {actions ? <View className="flex-row flex-wrap gap-[6px]">{actions}</View> : null}
      </View>
      <DashedLine />
    </View>
  );
}

/** プロフィールと、その人の投稿一覧 */
export function ProfileView({ pubkey, actions, heading }: { pubkey: string; actions?: ReactNode; heading?: ReactNode }) {
  const feed = useNoteFeed({ kinds: [NDKKind.Text, NDKKind.Repost], authors: [pubkey] }, pubkey);

  return (
    <NoteList
      events={feed.events}
      eose={feed.eose}
      loadMore={feed.loadMore}
      loadingMore={feed.loadingMore}
      exhausted={feed.exhausted}
      header={<ProfileHeader pubkey={pubkey} actions={actions} heading={heading} />}
    />
  );
}
