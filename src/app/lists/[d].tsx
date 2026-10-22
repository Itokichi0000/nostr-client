import { useFollows, useUserProfilesStore } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { PersonRow } from "@/components/PersonRow";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { pubkeyFromInput } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { useCanSign } from "@/nostr/account";
import { searchDirectory, usePreloadProfiles } from "@/nostr/directory";
import { deletePeopleList, renamePeopleList, setInList, usePeopleListStore, usePeopleLists } from "@/nostr/peopleLists";

function run(fn: () => Promise<void>, done?: string) {
  fn()
    .then(() => {
      feedback.sent();
      if (done) toast(done);
    })
    .catch((e: unknown) => {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    });
}

/** 1 つの人物リスト：名前を変える・人を足す／外す・フィードで見る・消す */
export default function ListScreen() {
  const params = useLocalSearchParams<{ d: string }>();
  const d = params.d ?? "";
  const list = usePeopleLists().find((l) => l.d === d);
  const ready = usePeopleListStore((s) => s.ready);
  const canSign = useCanSign();
  const follows = useFollows();
  usePreloadProfiles(follows);
  const profileCount = useUserProfilesStore((s) => s.profiles.size);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  // 足す人の候補：名前で探す（フォロー中の人が先）。npub を貼っても足せる
  const candidates = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    const direct = pubkeyFromInput(q);
    if (direct) return [direct];
    return searchDirectory(q, follows, 8).map((e) => e.pubkey);
    // 名簿が増えたら探し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, follows, profileCount]);

  if (!list) {
    return (
      <ScreenFrame>
        <Window title="リスト" onClose={goBack}>
          <EmptyState title={ready ? "リストが見つかりません" : "読み込み中…"} body={ready ? "消されたか、まだ届いていません" : undefined} />
        </Window>
      </ScreenFrame>
    );
  }

  const members = new Set(list.pubkeys);
  const guard = (fn: () => void) => (canSign ? fn() : explainReadonly());
  const toggle = (pubkey: string, on: boolean) => guard(() => run(() => setInList(d, pubkey, on), on ? "リストに入れました" : "リストから外しました"));
  const showFeed = () => {
    usePrefs.getState().setLastFeed(`list:${d}`);
    router.navigate("/");
  };
  const confirmDelete = () =>
    guard(() =>
      Alert.alert(`リスト「${list.title}」を消しますか？`, "ほかのクライアントからも消えます。", [
        { text: "やめる", style: "cancel" },
        {
          text: "消す",
          style: "destructive",
          onPress: () =>
            run(async () => {
              await deletePeopleList(d);
              goBack();
            }, "リストを消しました"),
        },
      ]),
    );

  return (
    <ScreenFrame>
      <Window title={list.title} status={`${list.pubkeys.length} 人`} onClose={goBack}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 24 }}>
          <View className="flex-row flex-wrap gap-[8px] p-[12px]">
            <Button
              icon="home"
              label="このリストのフィードを見る"
              variant="primary"
              size="sm"
              disabled={list.pubkeys.length === 0}
              onPress={showFeed}
            />
            <Button icon="edit" label="名前を変える" size="sm" onPress={() => guard(() => setRenaming(list.title))} />
            <Button icon="trash" label="消す" size="sm" onPress={confirmDelete} />
          </View>
          {renaming !== null ? (
            <View className="flex-row items-center gap-[8px] px-[12px] pb-[12px]">
              <View className="flex-1">
                <TextField value={renaming} onChangeText={setRenaming} accessibilityLabel="リストの新しい名前" autoFocus maxLength={40} />
              </View>
              <Button
                label="保存"
                variant="primary"
                onPress={() => {
                  const t = renaming;
                  setRenaming(null);
                  run(() => renamePeopleList(d, t), "名前を変えました");
                }}
              />
            </View>
          ) : null}
          <DashedLine />
          <View className="gap-[6px] p-[12px]">
            <Txt round className="text-[14px]">
              人を足す
            </Txt>
            <TextField
              value={query}
              onChangeText={setQuery}
              placeholder="名前・npub で探す"
              accessibilityLabel="リストに足す人を探す"
              returnKeyType="search"
            />
          </View>
          {candidates.map((p) => (
            <PersonRow
              key={p}
              pubkey={p}
              right={
                <Button
                  size="sm"
                  icon={members.has(p) ? "check" : "plus"}
                  label={members.has(p) ? "入っています" : "足す"}
                  variant={members.has(p) ? "selected" : "accent"}
                  onPress={() => toggle(p, !members.has(p))}
                />
              }
            />
          ))}
          <DashedLine />
          <Txt tone="sub" className="px-[16px] pb-[4px] pt-[14px] text-[12px] font-bold">
            このリストの人（{list.pubkeys.length}）
          </Txt>
          {list.pubkeys.length === 0 ? (
            <Txt tone="sub" className="px-[16px] py-[8px] text-[13px] leading-[20px]">
              まだ誰もいません。上で探して足すか、プロフィールの「リスト」から入れられます
            </Txt>
          ) : null}
          {list.pubkeys.map((p) => (
            <PersonRow
              key={p}
              pubkey={p}
              right={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="リストから外す"
                  hitSlop={8}
                  onPress={() => toggle(p, false)}
                  className="h-[34px] w-[34px] items-center justify-center rounded-full bg-chip"
                >
                  <Icon name="close" size={15} tone="sub" />
                </Pressable>
              }
            />
          ))}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
