// 遊び機能「ハイライト」（storyHighlights・初期オフ）：Kemuri の記録で大きく見ているときの「ハイライトに入れる」ボタン。
// 押すと確かめてから、期限のない写真の投稿として上げ直し、プロフィールのハイライトの並びに足す（nostr/storyHighlights.ts）。
// 入れられるのは、写真のある・みんなに上げた Kemuri だけ（親しい友達・選んだ人だけのものは出さない）
import { useState } from "react";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { usePlay } from "@/lib/play/flags";
import { useCanSign } from "@/nostr/account";
import type { Story } from "@/nostr/stories";
import { addHighlight, canHighlight, useHighlightDone } from "@/nostr/storyHighlights";

export function HighlightButton({ story }: { story: Story }) {
  const on = usePlay("storyHighlights");
  const canSign = useCanSign();
  const done = useHighlightDone((s) => s.ids.includes(story.id));
  const [busy, setBusy] = useState(false);
  if (!on || !canSign || !canHighlight(story)) return null;
  const run = async () => {
    setBusy(true);
    try {
      await addHighlight(story);
      feedback.sent();
      toast(t("ハイライトに入れました。プロフィールに並びます"));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const ask = () =>
    Alert.alert(t("ハイライトに入れますか？"), t("この写真を、消えない写真の投稿として上げ直し、プロフィールに並べます。ほかのアプリでは、ふつうの写真の投稿に見えます。"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("入れる"), onPress: () => void run() },
    ]);
  return (
    <Button
      testID="story-highlight-add"
      label={done ? t("ハイライトに入れました") : busy ? t("入れています…") : t("ハイライトに入れる")}
      icon="story"
      size="sm"
      disabled={busy || done}
      onPress={ask}
    />
  );
}
