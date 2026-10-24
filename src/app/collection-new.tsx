// 新しいコレクションを作る（add があれば、その投稿を入れて作る）
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView } from "react-native";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { createCollection } from "@/nostr/collections";

export default function CollectionNewScreen() {
  const { add } = useLocalSearchParams<{ add?: string }>();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const c = await createCollection(title, description, add);
      feedback.sent();
      toast(add ? `「${c.title}」を作って入れました` : `「${c.title}」を作りました`);
      router.replace(`/collection/${c.naddr}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScreenFrame>
      <Window title="新しいコレクション" onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
          <Txt tone="sub" className="text-[12.5px] leading-[19px]">
            だれでも見られる公開のまとめです（NIP-51 kind 30004）。ほかの人もフォローできます
          </Txt>
          <TextField value={title} onChangeText={setTitle} placeholder="題（例：心に残った投稿）" accessibilityLabel="コレクションの題" maxLength={80} />
          <TextField value={description} onChangeText={setDescription} placeholder="説明（なくてもよい）" accessibilityLabel="コレクションの説明" maxLength={400} multiline className="min-h-[70px]" />
          <Button variant="primary" icon="layers" label={busy ? "作っています…" : "作る"} disabled={busy} onPress={() => void create()} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
