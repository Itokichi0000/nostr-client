// Kemuri の記録で大きく見ているときの「ハイライトに入れる」ボタン。押すと、入れるまとまりを選ぶ（新しく作ることもできる）。
// 入れるときは、期限のない投稿として上げ直してから、まとまりの先頭に足す（nostr/storyHighlights.ts）。
// 入れられるのは、みんなに上げた Kemuri（写真・動画・文字）だけ（親しい友達・選んだ人だけのものは出さない）
import { router } from "expo-router";
import { useState } from "react";

import { Button } from "@/components/Button";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { highlightTitle } from "@/components/profile/ProfileHighlights";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { useAccount, useCanSign } from "@/nostr/account";
import type { Story } from "@/nostr/stories";
import { addToHighlight, canHighlight, useHighlightSets } from "@/nostr/storyHighlights";
import { MAX_HIGHLIGHT_SETS } from "@/nostr/storyHighlightTags";

export function HighlightButton({ story, onLeave }: { story: Story; onLeave?: () => void }) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const sets = useHighlightSets(me);
  const [busy, setBusy] = useState(false);
  if (!canSign || !me || story.pubkey !== me || !canHighlight(story)) return null;
  const add = async (d: string, title: string) => {
    setBusy(true);
    try {
      await addToHighlight(d, story);
      feedback.sent();
      toast(t("「{title}」に入れました", { title }));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const makeNew = () => {
    onLeave?.();
    router.push({ pathname: "/highlight-edit", params: { new: "1", add: story.id } });
  };
  const choose = () =>
    openSheet({
      title: t("ハイライトに入れる"),
      items: [
        ...(sets ?? []).map((s) => {
          const title = highlightTitle(s);
          return { label: title, icon: "story" as const, hint: t("{n} 件", { n: s.ids.length }), onPress: () => void add(s.d, title) };
        }),
        ...((sets?.length ?? 0) < MAX_HIGHLIGHT_SETS ? [{ label: t("新しいハイライト…"), icon: "plus" as const, onPress: makeNew }] : []),
      ],
    });
  return <Button testID="story-highlight-add" label={busy ? t("入れています…") : t("ハイライトに入れる")} icon="story" size="sm" disabled={busy} onPress={choose} />;
}
