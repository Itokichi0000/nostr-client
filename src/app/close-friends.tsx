// 親しい友達：親しい友達だけのけむりを見せる人。一覧は自分あてに暗号化して上げる（ほかの人には、だれを選んだかわからない）
import { useFollows, useUserProfilesStore } from "@nostr-dev-kit/react";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { PersonRow } from "@/components/PersonRow";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePreloadProfiles } from "@/nostr/directory";
import { MAX_CLOSE_FRIENDS, setCloseFriend, signerReadyForStories, useStories } from "@/nostr/stories";
import { t } from "@/i18n";

function Toggle({ pubkey, on }: { pubkey: string; on: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: on, busy }}
      accessibilityLabel={on ? t("親しい友達から外す") : t("親しい友達に入れる")}
      disabled={busy}
      onPress={async () => {
        setBusy(true);
        try {
          await setCloseFriend(pubkey, !on);
          feedback.tap();
        } catch (e) {
          toast(e instanceof Error ? e.message : String(e), "error");
        } finally {
          setBusy(false);
        }
      }}
      className={`h-[32px] w-[32px] items-center justify-center rounded-full ${on ? "bg-hot" : "bg-chip"}`}
      style={{ opacity: busy ? 0.5 : 1 }}
    >
      <Icon name={on ? "heart-filled" : "heart"} size={16} tone={on ? "panel" : "sub"} />
    </Pressable>
  );
}

export default function CloseFriendsScreen() {
  const friends = useStories((s) => s.closeFriends);
  // 開けずに待たせている一覧があれば、もう一度開いてみる
  useEffect(() => signerReadyForStories(), []);
  const follows = useFollows();
  const [q, setQ] = useState("");
  const people = useMemo(() => [...new Set([...(friends ?? []), ...follows])], [friends, follows]);
  usePreloadProfiles(people.slice(0, 300));
  const profiles = useUserProfilesStore((s) => s.profiles);
  const set = useMemo(() => new Set(friends ?? []), [friends]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return people
      .filter((p) => !needle || displayName(profiles.get(p), p).toLowerCase().includes(needle) || p.startsWith(needle))
      .sort((a, b) => Number(set.has(b)) - Number(set.has(a)))
      .slice(0, 300);
  }, [people, q, profiles, set]);
  return (
    <ScreenFrame>
      <Window title={t("親しい友達")} onClose={goBack}>
        <FlatList
          data={friends === null ? [] : shown}
          keyExtractor={(p) => p}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <View className="gap-[10px] px-[14px] pb-[6px] pt-[14px]">
              <Txt tone="sub" className="text-[12.5px] leading-[19px]">
                {t("親しい友達だけの Kemuri を見せる人（{n} / {max} 人）。一覧は自分あてに暗号化して保存するので、ほかの人にはわかりません", { n: set.size, max: MAX_CLOSE_FRIENDS })}
              </Txt>
              <TextField value={q} onChangeText={setQ} placeholder={t("名前でさがす")} accessibilityLabel={t("名前でさがす")} />
            </View>
          }
          renderItem={({ item }) => <PersonRow pubkey={item} right={<Toggle pubkey={item} on={set.has(item)} />} />}
          ListEmptyComponent={friends === null ? <SkeletonRows count={4} /> : <EmptyState title={t("まだだれもフォローしていません")} body={t("フォローしている人から選べます")} />}
        />
      </Window>
    </ScreenFrame>
  );
}
