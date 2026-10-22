// プロフィールの「リスト」：この人を入れる人物リスト（NIP-51）を選ぶ。押すたびに入れる・外す。新しいリストもここで作れる
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { createPeopleList, setInList, usePeopleListStore, usePeopleLists } from "@/nostr/peopleLists";
import { Button } from "./Button";
import { Icon } from "./icons/Icon";
import { closeSheet, openSheet } from "./overlay/ActionSheet";
import { toast } from "./overlay/Toast";
import { TextField } from "./TextField";
import { Txt } from "./Txt";

function ListPicker({ pubkey }: { pubkey: string }) {
  const lists = usePeopleLists();
  const ready = usePeopleListStore((s) => s.ready);
  const [busy, setBusy] = useState<string | null>(null);
  const [title, setTitle] = useState("");

  const act = (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    fn()
      .then(() => {
        feedback.sent();
        toast(done);
      })
      .catch((e: unknown) => {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      })
      .finally(() => setBusy(null));
  };

  return (
    <View className="gap-[4px] px-[12px] pb-[8px]">
      {!ready ? (
        <Txt tone="sub" className="px-[4px] py-[8px] text-[13px]">
          リストを読み込み中…
        </Txt>
      ) : null}
      {lists.map((l) => {
        const on = l.pubkeys.includes(pubkey);
        return (
          <Pressable
            key={l.d}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on, busy: busy === l.d }}
            accessibilityLabel={`リスト「${l.title}」`}
            disabled={!!busy}
            onPress={() => act(l.d, () => setInList(l.d, pubkey, !on), on ? `「${l.title}」から外しました` : `「${l.title}」に入れました`)}
            className={`flex-row items-center gap-[10px] rounded-[14px] px-[12px] py-[11px] ${on ? "bg-soft" : ""}`}
            style={({ pressed }) => ({ opacity: pressed || busy === l.d ? 0.6 : 1 })}
          >
            <View className={`h-[22px] w-[22px] items-center justify-center rounded-[7px] ${on ? "bg-accent" : "bg-chip"}`}>
              {on ? <Icon name="check" size={14} tone="panel" weight={3} /> : null}
            </View>
            <Txt className="flex-1 text-[15px]" numberOfLines={1}>
              {l.title}
            </Txt>
            <Txt tone="sub" className="text-[12px]">
              {l.pubkeys.length} 人
            </Txt>
          </Pressable>
        );
      })}
      <View className="flex-row items-center gap-[8px] pt-[6px]">
        <View className="flex-1">
          <TextField value={title} onChangeText={setTitle} placeholder="新しいリストの名前" accessibilityLabel="新しいリストの名前" maxLength={40} />
        </View>
        <Button
          icon="plus"
          label="作って入れる"
          variant="accent"
          disabled={!!busy}
          onPress={() => {
            if (!title.trim()) return toast("リストの名前を入れてください", "error");
            const t = title;
            setTitle("");
            act("new", () => createPeopleList(t, [pubkey]), `「${t.trim()}」を作って入れました`);
          }}
        />
      </View>
    </View>
  );
}

export function openListSheet(pubkey: string, name: string) {
  openSheet({
    title: `${name} をリストに`,
    header: <ListPicker pubkey={pubkey} />,
    items: [{ label: "リストを管理する", icon: "users", onPress: () => closeSheet(() => router.push("/lists")) }],
  });
}
