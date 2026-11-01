// バッジの画面（NIP-58）：大きな絵・名前・説明・作った人、もらった人（作った人が出した証だけ）と、プロフィールに飾っている人の数。
// 自分がもらっていれば「プロフィールに飾る／外す」、自分が作ったものなら「贈る」「直す」と、贈った証の取り消し。共有（naddr）。
// プロフィールのバッジ・もらったバッジの一覧・通知・投稿の中のカードからここを開く
import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { BadgeArt, BADGE_GOLD } from "@/components/badges/BadgeArt";
import { BadgeForm } from "@/components/badges/BadgeForm";
import { agoText, whenText } from "@/components/badges/BadgeTile";
import { GivePanel } from "@/components/badges/GivePanel";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { PersonRow } from "@/components/PersonRow";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { shareText } from "@/lib/share";
import { useAccount, useCanSign } from "@/nostr/account";
import { forgetBadgeAwards, useBadgeAwards, useBadgeHolderCount, type BadgeHolder } from "@/nostr/badgeAwards";
import {
  BADGE_DEF_KIND,
  badgeNaddr,
  coordFromBadgeParam,
  freshDef,
  freshOr,
  parseBadgeCoord,
  revokeAward,
  setBadgeShown,
  toBadge,
  useShownBadgeCoords,
  type Badge,
} from "@/nostr/badges";
import { useFetchEvent } from "@/nostr/eventCache";

/** もらった人の一覧を、一度に出す数 */
const PAGE = 30;

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View className="flex-1 items-center gap-[1px] rounded-[16px] bg-chip px-[8px] py-[9px]" accessible accessibilityLabel={`${label} ${value}`}>
      <Txt round className="text-[18px]">
        {value}
      </Txt>
      <Txt tone="sub" className="text-[11.5px]">
        {label}
      </Txt>
    </View>
  );
}

function Issuer({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`作った人：${name} のプロフィール`}
      onPress={() => router.push(`/user/${pubkey}`)}
      hitSlop={6}
      className="flex-row items-center gap-[6px] self-center rounded-full bg-chip py-[4px] pl-[4px] pr-[11px]"
    >
      <Avatar pubkey={pubkey} size={24} />
      <Txt tone="sub" className="text-[12.5px] font-bold" numberOfLines={1}>
        {name} が作ったバッジ
      </Txt>
    </Pressable>
  );
}

function RevokeButton({ pubkey, onPress }: { pubkey: string; onPress: () => void }) {
  const profile = useProfileValue(pubkey);
  return <Button size="sm" label="取り消す" accessibilityLabel={`${displayName(profile, pubkey)} への贈りものを取り消す`} onPress={onPress} />;
}

function confirmRevoke(badge: Badge, holder: BadgeHolder, me: string | null, onDone: () => void) {
  const together = new Set(holder.award.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1])).size;
  Alert.alert(
    `「${badge.name}」の贈りものを取り消しますか？`,
    `${together > 1 ? `同じ贈りもので一緒に贈った ${together} 人の分が、まとめて取り消されます。` : ""}取り消しの依頼（NIP-09）を送ります。リレーやほかのアプリによっては残ることがあります`,
    [
      { text: "やめる", style: "cancel" },
      {
        text: "取り消す",
        style: "destructive",
        onPress: () => {
          void revokeAward(holder.award)
            .then(() => {
              feedback.sent();
              toast("贈りものを取り消しました");
              forgetBadgeAwards(badge.coord, me ?? undefined);
              onDone();
            })
            .catch((e: unknown) => {
              feedback.error();
              toast(e instanceof Error ? e.message : String(e), "error");
            });
        },
      },
    ],
  );
}

export default function BadgeScreen() {
  const { naddr } = useLocalSearchParams<{ naddr: string }>();
  const param = typeof naddr === "string" ? naddr : "";
  const coord = useMemo(() => coordFromBadgeParam(param), [param]);
  const p = useMemo(() => parseBadgeCoord(coord), [coord]);
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const [retry, setRetry] = useState(0);
  const [nonce, setNonce] = useState(0);
  // naddr ならリレーの手がかりも使う（eventLoader が、座標の持ち主の署名を確かめた、いちばん新しい版を返す）
  const event = useFetchEvent(coord ? (param.startsWith("naddr1") ? param : coord) : false, retry);
  const [edited, setEdited] = useState<Badge | null>(null);
  const badge = useMemo(() => {
    if (!coord || !p) return null;
    const fromRelay =
      event && event.kind === BADGE_DEF_KIND && event.pubkey === p.issuer && (event.tagValue("d") ?? "") === p.d ? freshOr(toBadge(event)) : null;
    const local = edited ?? freshDef(coord) ?? null;
    if (fromRelay && local) return local.at > fromRelay.at ? local : fromRelay;
    return fromRelay ?? local;
  }, [coord, p, event, edited]);
  const awards = useBadgeAwards(coord, nonce);
  const holders = useBadgeHolderCount(coord, awards.awards, !awards.loading);
  const shown = useShownBadgeCoords(canSign ? me : null, nonce);
  const [shownNow, setShownNow] = useState<string[] | null>(null);
  const [mode, setMode] = useState<"give" | "edit" | null>(null);
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const mineReceived = me ? awards.people.find((h) => h.pubkey === me) : undefined;
  const isShown = !!coord && (shownNow ?? shown.coords).includes(coord);
  const mine = !!p && p.issuer === me && canSign;
  const link = coord ? badgeNaddr(coord) : null;

  if (!coord || !p)
    return (
      <ScreenFrame>
        <Window title="バッジ" onClose={goBack}>
          <EmptyState title="このバッジは開けません" body="リンクの形が正しくありません" />
        </Window>
      </ScreenFrame>
    );

  const toggleShown = async () => {
    if (!mineReceived || busy) return;
    setBusy(true);
    feedback.pop(!isShown);
    try {
      setShownNow(await setBadgeShown(coord, mineReceived.award.id, !isShown));
      toast(isShown ? "プロフィールから外しました" : "プロフィールに飾りました");
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <Window title={badge?.name ?? "バッジ"} onClose={goBack}>
        <ScrollView
          contentContainerStyle={{ padding: 16, gap: 14, width: "100%", maxWidth: 640, alignSelf: "center" }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
          {badge === null && event === undefined ? (
            <SkeletonRows count={2} />
          ) : badge === null ? (
            <EmptyState
              title="バッジが見つかりません"
              body="消されたか、つながっているリレーにありません"
              action={{ label: "もう一度", icon: "search", onPress: () => setRetry((n) => n + 1) }}
            />
          ) : (
            <>
              <View className="items-center gap-[10px] pt-[4px]">
                <View style={{ boxShadow: `0 10px 30px ${BADGE_GOLD}40`, borderRadius: 52 }}>
                  <BadgeArt badge={badge} size={168} />
                </View>
                <Txt round className="text-center text-[21px]" accessibilityRole="header">
                  {badge.name}
                </Txt>
                {badge.description ? <Txt className="text-center text-[14px] leading-[21px]">{badge.description}</Txt> : null}
                <Issuer pubkey={badge.issuer} />
              </View>

              <View className="flex-row gap-[8px]">
                <Stat value={awards.loading ? "…" : `${awards.people.length}${awards.capped ? "+" : ""} 人`} label="もらった人" />
                <Stat value={holders ? `${holders.n}${holders.capped ? "+" : ""} 人` : "…"} label="飾っている人" />
              </View>

              {mineReceived ? (
                <View className="gap-[8px] rounded-[18px] bg-soft p-[12px]">
                  <View className="flex-row items-center gap-[8px]">
                    <Icon name="award" size={16} color={BADGE_GOLD} />
                    <Txt className="flex-1 text-[13px] font-bold">あなたももらっています（{agoText(mineReceived.at)}）</Txt>
                  </View>
                  {canSign ? (
                    <Button
                      variant={isShown ? "selected" : "primary"}
                      icon={isShown ? "check" : "plus"}
                      label={busy ? "書いています…" : isShown ? "プロフィールに飾っています" : "プロフィールに飾る"}
                      accessibilityLabel={isShown ? "プロフィールから外す" : "プロフィールに飾る"}
                      disabled={busy || shown.loading}
                      onPress={() => void toggleShown()}
                    />
                  ) : null}
                  {isShown && canSign ? (
                    <Txt tone="sub" className="text-[11.5px]">
                      もう一度押すとプロフィールから外します。並べ替えは「バッジ」の「もらった」から
                    </Txt>
                  ) : null}
                </View>
              ) : null}

              {mine ? (
                <View className="gap-[8px]">
                  <View className="flex-row gap-[8px]">
                    <Button
                      style={{ flex: 1 }}
                      variant={mode === "give" ? "selected" : "accent"}
                      icon="award"
                      label="贈る"
                      accessibilityLabel={`「${badge.name}」を贈る`}
                      onPress={() => setMode(mode === "give" ? null : "give")}
                    />
                    <Button
                      style={{ flex: 1 }}
                      variant={mode === "edit" ? "selected" : "outline"}
                      icon="edit"
                      label="直す"
                      accessibilityLabel={`「${badge.name}」を直す`}
                      onPress={() => setMode(mode === "edit" ? null : "edit")}
                    />
                  </View>
                  {mode === "give" ? (
                    <GivePanel
                      badge={badge}
                      onGiven={() => {
                        setMode(null);
                        setNonce((n) => n + 1);
                      }}
                    />
                  ) : null}
                  {mode === "edit" ? (
                    <BadgeForm
                      initial={badge}
                      onCancel={() => setMode(null)}
                      onDone={(b) => {
                        setEdited(b);
                        setMode(null);
                      }}
                    />
                  ) : null}
                </View>
              ) : null}

              {link ? (
                <View className="flex-row gap-[8px]">
                  <Button
                    style={{ flex: 1 }}
                    icon="share"
                    label="共有"
                    onPress={() => void shareText(`${badge.name}\nhttps://njump.me/${link}`, `https://njump.me/${link}`)}
                  />
                  <Button
                    style={{ flex: 1 }}
                    icon="link"
                    label="リンクをコピー"
                    onPress={() => {
                      void Clipboard.setStringAsync(`nostr:${link}`).then(() => toast("バッジのリンクをコピーしました。投稿・DM に貼ると、カードで出ます"));
                    }}
                  />
                </View>
              ) : null}

              <View className="gap-[2px] pt-[4px]">
                <Txt round className="px-[2px] text-[15px]">
                  もらった人
                </Txt>
                <Txt tone="sub" className="px-[2px] text-[11.5px]">
                  作った人が贈ったものだけを数えています
                </Txt>
              </View>
              {awards.loading ? (
                <SkeletonRows count={3} />
              ) : awards.people.length === 0 ? (
                <Txt tone="sub" className="py-[10px] text-center text-[13px]">
                  まだだれももらっていません
                </Txt>
              ) : (
                <View className="overflow-hidden rounded-[18px] border border-line">
                  {awards.people.slice(0, limit).map((h, i) => (
                    <View key={h.pubkey} className={i > 0 ? "border-t border-line" : ""}>
                      <PersonRow
                        pubkey={h.pubkey}
                        sub={
                          <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
                            {whenText(h.at, "もらいました")}
                          </Txt>
                        }
                        right={
                          mine ? (
                            <RevokeButton pubkey={h.pubkey} onPress={() => confirmRevoke(badge, h, me, () => setNonce((n) => n + 1))} />
                          ) : undefined
                        }
                      />
                    </View>
                  ))}
                </View>
              )}
              {awards.people.length > limit ? <Button label={`もっと見る（あと ${awards.people.length - limit} 人）`} onPress={() => setLimit((n) => n + PAGE)} /> : null}
            </>
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
