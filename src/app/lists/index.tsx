import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { useCanSign } from "@/nostr/account";
import { createPeopleList, usePeopleListStore, usePeopleLists, type PeopleList } from "@/nostr/peopleLists";

/** リストの 1 行：名前・人数・はじめの何人かのアイコン */
function ListRow({ list }: { list: PeopleList }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`リスト「${list.title}」、${list.pubkeys.length}人`}
      onPress={() => router.push(`/lists/${encodeURIComponent(list.d)}`)}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      className="mx-[12px] mb-[10px] flex-row items-center gap-[12px] rounded-[18px] border border-line bg-panel px-[14px] py-[12px]"
    >
      <View className="h-[40px] w-[40px] items-center justify-center rounded-full bg-soft">
        <Icon name="users" size={20} tone="accent" />
      </View>
      <View className="flex-1 gap-[3px]">
        <Txt round className="text-[15px]" numberOfLines={1}>
          {list.title}
        </Txt>
        <View className="flex-row items-center gap-[6px]">
          <View className="flex-row">
            {list.pubkeys.slice(0, 5).map((p, i) => (
              <View key={p} style={{ marginLeft: i === 0 ? 0 : -7 }}>
                <Avatar pubkey={p} size={20} border="line" />
              </View>
            ))}
          </View>
          <Txt tone="sub" className="text-[12px]">
            {list.pubkeys.length} 人
          </Txt>
        </View>
      </View>
      <Icon name="chevron-right" size={18} tone="sub" />
    </Pressable>
  );
}

/** 人物リスト（NIP-51）の一覧と、新しいリストを作る */
export default function ListsScreen() {
  const lists = usePeopleLists();
  const ready = usePeopleListStore((s) => s.ready);
  const canSign = useCanSign();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!canSign) return explainReadonly();
    if (!title.trim()) return toast("リストの名前を入れてください", "error");
    setBusy(true);
    try {
      const d = await createPeopleList(title);
      feedback.sent();
      setTitle("");
      router.push(`/lists/${encodeURIComponent(d)}`);
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <Window title="リスト" status="NIP-51 の人物リスト" onClose={goBack}>
        <ScrollView className="bg-page" keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingVertical: 12 }}>
          <View className="mx-[12px] mb-[14px] gap-[8px] rounded-[18px] border border-line bg-panel p-[14px]">
            <Txt round className="text-[15px]">
              新しいリスト
            </Txt>
            <Txt tone="sub" className="text-[12px] leading-[18px]">
              見たい人だけを集めると、ホームの上の切り替えにそのリストのフィードが出ます。ほかのクライアントとも共有されます
            </Txt>
            <View className="flex-row items-center gap-[8px]">
              <View className="flex-1">
                <TextField
                  value={title}
                  onChangeText={setTitle}
                  placeholder="例：ビットコイナー、近所の人"
                  accessibilityLabel="新しいリストの名前"
                  returnKeyType="done"
                  onSubmitEditing={create}
                  maxLength={40}
                />
              </View>
              <Button icon="plus" label={busy ? "作っています…" : "作る"} variant="primary" disabled={busy} onPress={create} />
            </View>
          </View>
          {lists.map((l) => (
            <ListRow key={l.d} list={l} />
          ))}
          {lists.length === 0 ? (
            <EmptyState
              title={ready ? "リストはまだありません" : "読み込み中…"}
              body={ready ? "プロフィールの「リスト」からも、その人を入れるリストを作れます" : undefined}
            />
          ) : null}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
