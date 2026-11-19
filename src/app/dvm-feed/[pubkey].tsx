// おすすめのフィード（NIP-90 DVM）を、ホームに足す前にためしに見る
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { Button } from "@/components/Button";
import { DvmFeedView } from "@/components/home/DvmFeedView";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { addDvmFeed, allowDvmPreview, dvmPreviewAllowed, useDvmChoices, useDvmInfo } from "@/nostr/dvmFeeds";
import { t } from "@/i18n";

export default function DvmFeedScreen() {
  const { pubkey } = useLocalSearchParams<{ pubkey: string }>();
  const pk = typeof pubkey === "string" && /^[0-9a-f]{64}$/.test(pubkey) ? pubkey : null;
  const info = useDvmInfo(pk);
  const added = useDvmChoices((s) => s.list.some((c) => c.pubkey === pk));
  // リンクから開いただけでは頼まない（頼むと、自分の鍵で署名した依頼が公開のリレーに出る）。ホームに足してあるフィードと、
  // アプリの中の一覧から選んだフィードは、すぐ頼む
  const [asked, setAsked] = useState(false);
  const go = !!pk && (added || asked || dvmPreviewAllowed(pk));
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
        {!pk ? (
          <EmptyState title={t("このフィードは開けません")} />
        ) : go ? (
          <DvmFeedView pubkey={pk} />
        ) : (
          <EmptyState
            title={t("このフィードを読み込みますか？")}
            body={t("読み込むと、このフィードを作っているサービス（DVM）に、あなたのアカウントの名前でおすすめを頼みます。頼んだことは公開のリレーに出ます。")}
            action={{
              label: t("読み込む"),
              icon: "compass",
              onPress: () => {
                allowDvmPreview(pk);
                setAsked(true);
              },
            }}
          />
        )}
      </Window>
    </ScreenFrame>
  );
}
