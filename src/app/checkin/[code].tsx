// 会場チェックイン（遊び機能 checkin。初期オフ）：参加者の画面。会場の QR（satsosnostr://checkin/<バッジの naddr>）を読むと開く。
// 開いただけでは何も送らない。「チェックインする」を押すと、主催者に DM（NIP-17）で知らせる（本文にバッジの naddr、rumor に
// noroshi-checkin タグ）。バッジは主催者が確かめてから贈る（自動ではもらえない）
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { LiveOff, PersonLine } from "@/components/live/LiveParts";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { useAccount, useCanSign } from "@/nostr/account";
import { badgeNaddr, coordFromBadgeParam, latestDefs, parseBadgeCoord, type Badge } from "@/nostr/badges";
import { CUSTOM_TAGS } from "@/nostr/customEvents";
import { sendDm } from "@/nostr/dm/store";

export default function CheckinScreen() {
  const on = usePlay("checkin");
  const { code } = useLocalSearchParams<{ code: string }>();
  return (
    <ScreenFrame>
      <Window title={t("チェックイン")} onClose={goBack}>
        {on ? <Checkin code={code} /> : <LiveOff title={t("会場チェックイン")} />}
      </Window>
    </ScreenFrame>
  );
}

function Checkin({ code }: { code: string | undefined }) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const coord = coordFromBadgeParam(code);
  const issuer = parseBadgeCoord(coord)?.issuer ?? null;
  const [badge, setBadge] = useState<Badge | null | undefined>(undefined);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  useEffect(() => {
    if (!coord) return;
    let alive = true;
    latestDefs([coord])
      .then((m) => {
        if (alive) setBadge(m.get(coord) ?? null);
      })
      .catch(() => {
        if (alive) setBadge(null);
      });
    return () => {
      alive = false;
    };
  }, [coord]);

  if (!coord || !issuer) return <EmptyState title={t("チェックインのリンクを読めませんでした")} />;
  const naddr = badgeNaddr(coord);
  const name = badge?.name ?? t("（名前を読み込んでいます）");

  const send = async () => {
    if (!canSign) return explainReadonly();
    if (!naddr || state !== "idle") return;
    setState("sending");
    try {
      await sendDm(issuer, `${t("「{name}」にチェックインしました", { name: badge?.name ?? "" })}\nnostr:${naddr}`, [[CUSTOM_TAGS.checkin, coord]]);
      setState("sent");
    } catch (e) {
      setState("idle");
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 14, maxWidth: 520, width: "100%", alignSelf: "center" }}>
      <View className="items-center gap-[8px] rounded-[16px] border border-line bg-chip px-[14px] py-[16px]">
        <Icon name="award" size={28} tone="accent" />
        <Txt className="text-center text-[17px] font-bold" round>
          {name}
        </Txt>
        {badge?.description ? (
          <Txt tone="sub" className="text-center text-[12px]">
            {badge.description}
          </Txt>
        ) : null}
        <PersonLine pubkey={issuer} note={t("主催")} />
      </View>
      {issuer === me ? (
        <Txt tone="sub" className="text-[12px]">
          {t("これは自分が出した会場の QR です")}
        </Txt>
      ) : state === "sent" ? (
        <View testID="checkin-sent" className="gap-[8px]">
          <Txt className="text-[14px] font-bold">{t("チェックインを主催者に知らせました")}</Txt>
          <Txt tone="sub" className="text-[12px] leading-[18px]">
            {t("バッジは、主催者が確かめてから贈ります。届いたら、バッジの画面に出ます")}
          </Txt>
          <Button icon="mail" label={t("主催者との DM を開く")} onPress={() => router.push(`/dm/${issuer}`)} />
        </View>
      ) : (
        <View className="gap-[8px]">
          <Button icon="check" label={t("チェックインする")} variant="primary" disabled={state === "sending" || !naddr} onPress={send} />
          <Txt tone="sub" className="text-[11.5px] leading-[17px]">
            {t("押すと、主催者に暗号化した DM（NIP-17）で「チェックインしました」と送ります。開いただけでは何も送りません")}
          </Txt>
        </View>
      )}
    </ScrollView>
  );
}
