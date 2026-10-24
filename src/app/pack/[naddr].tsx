// 1 つのフォローパック：中の人の一覧と、まとめてフォロー
import { NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent } from "@nostr-dev-kit/react";
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, View } from "react-native";

import { Button } from "@/components/Button";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { toast } from "@/components/overlay/Toast";
import { FollowButton, PersonRow } from "@/components/PersonRow";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { followMany, NoContactsError } from "@/nostr/actions";
import { useAccount, useCanSign } from "@/nostr/account";
import { useAddressable } from "@/nostr/addressable";
import { usePreloadProfiles } from "@/nostr/directory";
import { parsePack } from "@/nostr/packs";

const KINDS = [NDKKind.FollowPack, NDKKind.FollowSet];

export default function PackScreen() {
  const params = useLocalSearchParams<{ naddr: string }>();
  const event = useAddressable(params.naddr, KINDS);
  const pack = useMemo(() => (event ? parsePack(event) : null), [event]);
  const follows = useFollows();
  const contacts = useNDKSessionEvent(NDKKind.Contacts);
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const [busy, setBusy] = useState(false);
  usePreloadProfiles(pack?.people ?? []);
  const notYet = (pack?.people ?? []).filter((p) => p !== me && !follows.has(p));

  const followAll = async (startEmpty = false) => {
    setBusy(true);
    try {
      const n = await followMany(contacts, notYet, { startEmpty });
      feedback.sent();
      toast(n > 0 ? `${n} 人をフォローしました` : "みんなフォロー中です");
    } catch (e) {
      if (e instanceof NoContactsError && !startEmpty) {
        Alert.alert("フォロー一覧を新しく作りますか？", "このアカウントのフォロー一覧が、リレーに見つかりませんでした。", [
          { text: "やめる", style: "cancel" },
          { text: "作ってフォロー", onPress: () => void followAll(true) },
        ]);
        return;
      }
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  if (event === null)
    return (
      <ScreenFrame>
        <Window title="フォローパック" onClose={goBack}>
          <EmptyState title="見つかりませんでした" body="リンクが壊れているか、もう消されたようです" />
        </Window>
      </ScreenFrame>
    );

  return (
    <ScreenFrame>
      <Window title={pack?.title ?? "フォローパック"} onClose={goBack}>
        {!pack ? (
          <SkeletonRows count={4} />
        ) : (
          <FlatList
            data={pack.people}
            keyExtractor={(p) => p}
            ListHeaderComponent={
              <View className="gap-[8px] border-b border-line px-[16px] pb-[12px] pt-[14px]">
                {pack.description ? <Txt className="text-[14px] leading-[21px]">{pack.description}</Txt> : null}
                <Txt tone="sub" className="text-[12px]">
                  {pack.people.length} 人 · フォローしていない人 {notYet.length} 人
                </Txt>
                {canSign && notYet.length > 0 ? (
                  <Button label={`${notYet.length} 人をまとめてフォロー`} icon="user-plus" variant="primary" disabled={busy} onPress={() => void followAll()} />
                ) : null}
              </View>
            }
            renderItem={({ item }) => <PersonRow pubkey={item} right={<FollowButton pubkey={item} />} />}
          />
        )}
      </Window>
    </ScreenFrame>
  );
}
