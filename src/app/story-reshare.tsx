// ほかの人の Kemuri を、自分の Kemuri に載せる（Instagram の「ストーリーズに追加」）。
// 見本は見る画面と同じ形（StoryBody の載せた形）。ひとことを添えて、みんなに上げる（載せられるのは、みんなに上げた Kemuri だけ）
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { EmptyState } from "@/components/Placeholders";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { StoryBody } from "@/components/story/StoryBody";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { canReshare, reshareStory, useStories, type Story } from "@/nostr/stories";
import { t } from "@/i18n";

export default function StoryReshareScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const original = useStories((s) => (id ? s.byId[id] : undefined));
  const me = useStories((s) => s.owner);
  const profile = useProfileValue(original?.pubkey);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);

  if (!original || !canReshare(original, me))
    return (
      <ScreenFrame>
        <Window title={t("Kemuri に載せる")} onClose={goBack}>
          <EmptyState title={t("この Kemuri は載せられません")} body={t("みんなに上げた、ほかの人の Kemuri だけを載せられます（消えたものは載せられません）")} />
        </Window>
      </ScreenFrame>
    );

  const preview: Story = {
    id: "preview",
    pubkey: me ?? original.pubkey,
    createdAt: original.createdAt,
    expires: original.expires,
    text: caption.trim(),
    image: original.image,
    bg: original.bg,
    size: original.size,
    from: { pubkey: original.pubkey, text: original.image ? undefined : original.text },
  };

  const post = async () => {
    setBusy(true);
    feedback.send();
    try {
      await reshareStory(original, caption);
      feedback.sent();
      toast(t("自分の Kemuri に載せました。24 時間で消えます"));
      // 見ていた Kemuri の画面も閉じて、ホームに戻る（Instagram と同じ）
      goBack();
      if (router.canGoBack()) goBack();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <Window title={t("Kemuri に載せる")} onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16, width: "100%", maxWidth: 560, alignSelf: "center" }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          <View className="items-center">
            <View accessibilityLabel={t("載せる Kemuri の見本")} className="overflow-hidden rounded-[22px] bg-black" style={{ height: 420, aspectRatio: 9 / 16, maxWidth: "100%" }}>
              <StoryBody story={preview} />
            </View>
          </View>
          <TextField value={caption} onChangeText={setCaption} placeholder={t("ひとこと（なくてもよい）")} accessibilityLabel={t("載せるときのひとこと")} maxLength={500} />
          <Txt tone="sub" className="text-[12px] leading-[18px]">
            {t("{name} の Kemuri を、あなたの Kemuri としてみんなに上げます。元の人の名前が付き、元の Kemuri を指す印（q タグ）が入ります", { name: displayName(profile, original.pubkey) })}
          </Txt>
          <Button variant="primary" icon="story" label={busy ? t("載せています…") : t("自分の Kemuri に載せる")} disabled={busy} onPress={() => void post()} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
