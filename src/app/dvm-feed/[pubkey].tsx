// おすすめのフィード（NIP-90 DVM）を、ホームに足す前にためしに見る
import { useLocalSearchParams } from "expo-router";

import { Button } from "@/components/Button";
import { DvmFeedView } from "@/components/home/DvmFeedView";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { addDvmFeed, useDvmChoices, useDvmInfo } from "@/nostr/dvmFeeds";
import { t } from "@/i18n";

export default function DvmFeedScreen() {
  const { pubkey } = useLocalSearchParams<{ pubkey: string }>();
  const pk = typeof pubkey === "string" && /^[0-9a-f]{64}$/.test(pubkey) ? pubkey : null;
  const info = useDvmInfo(pk);
  const added = useDvmChoices((s) => s.list.some((c) => c.pubkey === pk));
  return (
    <ScreenFrame>
      <Window
        title={info?.name ?? t("おすすめのフィード")}
        onClose={goBack}
        right={
          info && !info.paid && !added ? (
            <Button
              size="sm"
              icon="plus"
              variant="accent"
              label={t("ホームに足す")}
              onPress={() => {
                feedback.pop();
                addDvmFeed(info);
                toast(t("「{name}」をホームに足しました", { name: info.name }));
              }}
            />
          ) : undefined
        }
      >
        {pk ? <DvmFeedView pubkey={pk} /> : <EmptyState title={t("このフィードは開けません")} />}
      </Window>
    </ScreenFrame>
  );
}
