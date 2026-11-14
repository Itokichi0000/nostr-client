// その人のバッジ（NIP-58）をすべて：プロフィールに飾っている順（バッジのまとまり（Badge Set）があれば、まとまりごと）。
// 飾っていなければ、もらった順。その人が作ったバッジも下に。押すとバッジの画面。プロフィールのバッジのカードの「すべて見る」から開く
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { ScrollView, View } from "react-native";

import { BadgeTile } from "@/components/badges/BadgeTile";
import { Button } from "@/components/Button";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { useHeldBadges, useMyBadgeDefs, type HeldBadge } from "@/nostr/badges";
import { t } from "@/i18n";

export default function UserBadgesScreen() {
  const { pubkey: raw } = useLocalSearchParams<{ pubkey: string }>();
  const pubkey = typeof raw === "string" && /^[0-9a-f]{64}$/.test(raw) ? raw : undefined;
  const profile = useProfileValue(pubkey);
  const me = useAccount((s) => s.pubkey);
  const { list, chosen, loading } = useHeldBadges(pubkey);
  // この人が作ったバッジ（badges.page の「作ったもの」）
  const made = useMyBadgeDefs(pubkey ?? null);
  // まとまりごと（まとまりのないものは先頭）
  const groups: { title: string | null; items: HeldBadge[] }[] = [];
  for (const b of list) {
    const title = b.group ?? null;
    const g = groups.find((x) => x.title === title);
    if (g) g.items.push(b);
    else groups.push({ title, items: [b] });
  }
  const name = pubkey ? displayName(profile, pubkey) : "";
  return (
    <ScreenFrame>
      <Window title={pubkey ? t("{name} のバッジ", { name }) : t("バッジ")} onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14, width: "100%", maxWidth: 640, alignSelf: "center" }}>
          {!pubkey ? (
            <EmptyState title={t("この人のバッジは開けません")} body={t("リンクの形が正しくありません")} />
          ) : loading ? (
            <SkeletonRows count={2} />
          ) : list.length === 0 ? (
            <EmptyState title={t("もらったバッジはまだありません")} body={t("バッジ（NIP-58）を贈られると、ここに並びます")} />
          ) : (
            <>
              <Txt tone="sub" className="text-[12px]">
                {chosen ? t("プロフィールに飾っている {n} 個（本人が選んだ順）", { n: list.length }) : t("もらったバッジ {n} 個（新しい順。まだ飾っていません）", { n: list.length })}
              </Txt>
              {groups.map((g) => (
                <View key={g.title ?? "-"} className="gap-[10px]">
                  {g.title ? (
                    <Txt round className="text-[14.5px]">
                      {g.title}
                    </Txt>
                  ) : null}
                  <View className="flex-row flex-wrap" style={{ gap: 12 }}>
                    {g.items.map((b) => (
                      <BadgeTile key={b.coord} badge={b} size={72} width={92} showIssuer />
                    ))}
                  </View>
                </View>
              ))}
            </>
          )}
          {made.list.length > 0 ? (
            <View className="gap-[10px] pt-[6px]">
              <Txt round className="text-[14.5px]">
                {t("{name} が作ったバッジ（{n}）", { name, n: made.list.length })}
              </Txt>
              <View className="flex-row flex-wrap" style={{ gap: 12 }}>
                {made.list.map((b) => (
                  <BadgeTile key={b.coord} badge={b} size={72} width={92} />
                ))}
              </View>
            </View>
          ) : null}
          {pubkey && pubkey === me ? <Button icon="award" label={t("バッジを飾る・作る・贈る")} onPress={() => router.push("/badges")} /> : null}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
