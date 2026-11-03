// 人のリスト（NIP-51 kind 30000）を直す：名前を変える・人を足す・外す・ホームのフィードに足す・消す
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { PersonRow } from "@/components/PersonRow";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { stopIfSecret } from "@/lib/secretGuard";
import { useCanSign } from "@/nostr/account";
import { resolvePubkey } from "@/nostr/actions";
import { usePreloadProfiles } from "@/nostr/directory";
import { deletePeopleList, MAX_LIST_TITLE, renamePeopleList, setListMember, usePeopleList, usePeopleListsStore } from "@/nostr/peopleLists";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function RemoveButton({ d, pubkey }: { d: string; pubkey: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="リストから外す"
      accessibilityState={{ busy }}
      hitSlop={8}
      disabled={busy}
      onPress={() => {
        setBusy(true);
        feedback.pop(false);
        setListMember(d, pubkey, false)
          .catch((e: unknown) => {
            feedback.error();
            toast(errText(e), "error");
          })
          .finally(() => setBusy(false));
      }}
      className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip"
      style={{ opacity: busy ? 0.5 : 1 }}
    >
      <Icon name="close" size={15} tone="sub" />
    </Pressable>
  );
}

export default function PeopleListScreen() {
  const { d = "" } = useLocalSearchParams<{ d: string }>();
  const list = usePeopleList(d);
  const ready = usePeopleListsStore((s) => s.ready);
  const canSign = useCanSign();
  const homeFeeds = usePrefs((s) => s.homeFeeds);
  const setHomeFeeds = usePrefs((s) => s.setHomeFeeds);
  const onHome = homeFeeds.includes(`list:${d}`);
  const [title, setTitle] = useState<string | null>(null);
  const [who, setWho] = useState("");
  const [busy, setBusy] = useState(false);
  usePreloadProfiles(list?.pubkeys ?? []);

  const guard = (fn: () => Promise<unknown>, done?: string) => {
    if (!canSign) return explainReadonly();
    setBusy(true);
    fn()
      .then(() => {
        if (done) toast(done);
      })
      .catch((e: unknown) => {
        feedback.error();
        toast(errText(e), "error");
      })
      .finally(() => setBusy(false));
  };

  const rename = () => {
    const next = (title ?? "").trim();
    if (!list || !next || next === list.title) return setTitle(null);
    // リストの名前は公開される（秘密鍵が入っていたら変えない）
    if (stopIfSecret(next)) return;
    guard(async () => {
      await renamePeopleList(d, next);
      setTitle(null);
    }, "名前を変えました");
  };

  const add = () =>
    guard(async () => {
      const pubkey = await resolvePubkey(who);
      if (!pubkey) throw new Error("npub・NIP-05（name@example.com）を入れてください");
      if (list?.pubkeys.includes(pubkey)) throw new Error("その人はもう入っています");
      feedback.pop(true);
      await setListMember(d, pubkey, true);
      setWho("");
    }, "リストに足しました");

  const toggleHome = () => {
    feedback.tap();
    setHomeFeeds(onHome ? homeFeeds.filter((id) => id !== `list:${d}`) : [...homeFeeds, `list:${d}`]);
    toast(onHome ? "ホームのフィードから外しました" : "ホームのフィードに足しました");
  };

  /** ホームを、このリストのフィードにして開く */
  const readOnHome = () => {
    usePrefs.getState().setLastFeed(`list:${d}`);
    router.navigate("/");
  };

  const remove = () =>
    Alert.alert(`「${list?.title ?? "リスト"}」を消しますか？`, "削除の依頼を送ります。リレーによっては残ることがあります（中身は空にします）。", [
      { text: "やめる", style: "cancel" },
      {
        text: "消す",
        style: "destructive",
        onPress: () =>
          guard(async () => {
            await deletePeopleList(d);
            if (onHome) setHomeFeeds(usePrefs.getState().homeFeeds.filter((id) => id !== `list:${d}`));
            goBack();
          }, "リストを消しました"),
      },
    ]);

  if (!list) {
    return (
      <ScreenFrame>
        <Window title="人のリスト" onClose={goBack}>
          {ready ? <EmptyState title="リストが見つかりません" body="消したリストか、まだ届いていないリストです" /> : <SkeletonRows count={3} />}
        </Window>
      </ScreenFrame>
    );
  }

  return (
    <ScreenFrame>
      <Window title={list.title} onClose={goBack}>
        <FlatList
          data={list.pubkeys}
          keyExtractor={(p) => p}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListHeaderComponent={
            <View className="gap-[12px] border-b border-line px-[14px] pb-[14px] pt-[14px]">
              <View className="flex-row items-center gap-[8px]">
                <View className="flex-1">
                  <TextField
                    value={title ?? list.title}
                    // 字数で切る前に秘密鍵を見る（入力欄の maxLength で切られると、秘密鍵の形でなくなり見つけられない）
                    onChangeText={(t) => {
                      if (!stopIfSecret(t)) setTitle([...t].slice(0, MAX_LIST_TITLE).join(""));
                    }}
                    accessibilityLabel="リストの名前"
                    returnKeyType="done"
                    onSubmitEditing={rename}
                  />
                </View>
                {title !== null && title.trim() !== list.title ? <Button size="sm" label="名前を変える" variant="accent" disabled={busy} onPress={rename} /> : null}
              </View>
              <View className="flex-row flex-wrap gap-[8px]">
                <Button size="sm" icon={onHome ? "check" : "home"} label={onHome ? "ホームに出しています" : "ホームのフィードに足す"} variant={onHome ? "selected" : "outline"} onPress={toggleHome} />
                {onHome ? <Button size="sm" icon="home" label="ホームで読む" onPress={readOnHome} /> : null}
              </View>
              <View className="flex-row items-center gap-[8px]">
                <View className="flex-1">
                  <TextField
                    value={who}
                    onChangeText={setWho}
                    placeholder="npub・NIP-05 で人を足す"
                    accessibilityLabel="リストに足す人（npub・NIP-05）"
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="done"
                    onSubmitEditing={add}
                  />
                </View>
                <Button icon="user-plus" label="足す" disabled={busy || !who.trim()} onPress={add} />
              </View>
              <Txt tone="sub" className="text-[12px] leading-[18px]">
                {`${list.pubkeys.length} 人。人のプロフィールの「⋯」→「リストに追加…」からも足せます。`}
              </Txt>
            </View>
          }
          renderItem={({ item }) => <PersonRow pubkey={item} right={canSign ? <RemoveButton d={d} pubkey={item} /> : undefined} />}
          ListEmptyComponent={<EmptyState title="まだだれも入っていません" body="上の欄に npub・NIP-05 を入れるか、人のプロフィールの「⋯」から足してください" />}
          ListFooterComponent={
            canSign ? (
              <View className="items-start px-[14px] py-[18px]">
                <Button size="sm" icon="trash" label="このリストを消す" disabled={busy} onPress={remove} />
              </View>
            ) : null
          }
        />
      </Window>
    </ScreenFrame>
  );
}
