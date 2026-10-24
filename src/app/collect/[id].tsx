// 投稿をコレクションに入れる・外す
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { CollectionCard } from "@/components/CollectionCard";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { COLLECTION_KIND, setInCollection, useCollections, type Collection } from "@/nostr/collections";

function Toggle({ c, id }: { c: Collection; id: string }) {
  const on = c.ids.includes(id);
  const [busy, setBusy] = useState(false);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: on, busy }}
      accessibilityLabel={on ? `「${c.title}」から外す` : `「${c.title}」に入れる`}
      disabled={busy}
      onPress={async () => {
        setBusy(true);
        try {
          await setInCollection(c, id, !on);
          feedback.tap();
          toast(on ? `「${c.title}」から外しました` : `「${c.title}」に入れました`);
        } catch (e) {
          toast(e instanceof Error ? e.message : String(e), "error");
        } finally {
          setBusy(false);
        }
      }}
      className={`h-[34px] w-[34px] items-center justify-center rounded-full ${on ? "bg-accent" : "bg-chip"}`}
      style={{ opacity: busy ? 0.5 : 1 }}
    >
      <Icon name={on ? "check" : "plus"} size={16} tone={on ? "panel" : "sub"} />
    </Pressable>
  );
}

export default function CollectScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const me = useAccount((s) => s.pubkey);
  const filters = useMemo(() => (me ? [{ kinds: [COLLECTION_KIND], authors: [me] }] : null), [me]);
  const { list, loading } = useCollections(filters, `mine:${me}`, true);
  return (
    <ScreenFrame>
      <Window title="コレクションに入れる" onClose={goBack}>
        <FlatList
          data={list}
          keyExtractor={(c) => c.coord}
          contentContainerStyle={{ padding: 14, gap: 8 }}
          ListHeaderComponent={
            <View className="gap-[10px] pb-[4px]">
              <Button variant="accent" icon="plus" label="新しいコレクションを作って入れる" onPress={() => router.replace({ pathname: "/collection-new", params: { add: id } })} />
            </View>
          }
          renderItem={({ item }) => <CollectionCard c={item} right={<Toggle c={item} id={id} />} />}
          ListEmptyComponent={
            loading ? (
              <SkeletonRows count={2} />
            ) : (
              <Txt tone="sub" className="text-[12.5px]">
                まだコレクションがありません。上のボタンから作れます
              </Txt>
            )
          }
        />
      </Window>
    </ScreenFrame>
  );
}
