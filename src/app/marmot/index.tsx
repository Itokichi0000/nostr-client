// Marmot のグループ（MLS で端から端まで暗号化したグループチャット）：はじめる・招待・グループの一覧。
// いまの NIP-17 のグループ DM とは別のしくみで、相手も Marmot に対応したアプリ（White Noise など）を使っている必要がある
import { NDKKind } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { nip19 } from "nostr-tools";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { CompatNotice } from "@/components/marmot/CompatNotice";
import { GroupAvatar } from "@/components/marmot/GroupAvatar";
import { Icon } from "@/components/icons/Icon";
import { RowPress } from "@/components/motion";
import { RelativeTime } from "@/components/note/TimeStamp";
import { CountBadge } from "@/components/RoundIconButton";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { MascotEmpty } from "@/components/mascot/Mascot";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { displayName, relativeTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { acceptMarmotInvite, declineMarmotInvite, disableMarmot, enableMarmot, ensureKeyPackage, previewMarmotInvite } from "@/nostr/marmot/engine";
import { isMarmotOn } from "@/nostr/marmot/flags";
import { isFollowing } from "@/nostr/myFollows";
import { useMarmot, type MarmotGroup, type MarmotInvite } from "@/nostr/marmot/state";
import { t } from "@/i18n";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Intro({ onStart, busy }: { onStart: () => void; busy: boolean }) {
  const points: [string, string][] = [
    [t("過去も未来も守る"), t("鍵が入れ替わり続けるので、もし鍵がもれても、前後のメッセージは読まれません")],
    [t("だれと話しているかも隠す"), t("リレーに出るのは使い捨ての鍵で署名した暗号文だけ。参加者の名前は出ません")],
    [t("相手のアプリも対応が要る"), t("White Noise など、Marmot に対応したアプリを使っている人だけを招待できます")],
    [t("端末ごとに参加する"), t("グループの鍵はこの端末の中だけ。ほかの端末では、その端末で招待を受けます。前の履歴は移りません")],
  ];
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
      <View className="items-center gap-[8px] py-[10px]">
        <View className="h-[64px] w-[64px] items-center justify-center rounded-[22px] bg-soft">
          <Icon name="shield" size={30} tone="accent" />
        </View>
        <Txt round className="text-center text-[19px]">
          {t("グループチャット")}
        </Txt>
        <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
          {t("MLS という方式で、端から端まで暗号化したグループチャットです")}
        </Txt>
      </View>
      <CompatNotice />
      <View className="gap-[10px] rounded-[18px] bg-chip p-[14px]">
        {points.map(([title, body]) => (
          <View key={title} className="gap-[2px]">
            <Txt className="text-[14px] font-bold">{title}</Txt>
            <Txt tone="sub" className="text-[12.5px] leading-[19px]">
              {body}
            </Txt>
          </View>
        ))}
      </View>
      <Txt tone="sub" className="text-[12px] leading-[18px]">
        {t("はじめると、ほかの人があなたを招待するための「鍵パッケージ」を、あなたの書き込みリレーに公開します（Marmot を使っていることが、ほかの人にわかります）。あとでやめることもできます。")}
      </Txt>
      <Button variant="primary" size="lg" icon="shield" label={busy ? t("準備しています…") : t("グループチャットをはじめる")} disabled={busy} onPress={onStart} style={{ height: 50 }} />
      <Txt tone="sub" className="text-center text-[11.5px] leading-[17px]">
        {t("まだ新しいしくみです（ライブラリは開発中の版）。大事な話は、相手に届いたかを確かめながら使ってください")}
      </Txt>
    </ScrollView>
  );
}

function InviteCard({ invite, canSign }: { invite: MarmotInvite; canSign: boolean }) {
  const profile = useProfileValue(invite.from);
  const from = displayName(profile, invite.from);
  const [busy, setBusy] = useState(false);
  // フォローしていない人の招待は、開くと決めたときにはじめて中を読む
  const open = async () => {
    setBusy(true);
    try {
      await previewMarmotInvite(invite.id);
    } catch (e) {
      toast(t("招待を開けませんでした：{reason}", { reason: message(e) }), "error");
    } finally {
      setBusy(false);
    }
  };
  const join = async () => {
    if (!canSign) return explainReadonly();
    setBusy(true);
    try {
      const id = await acceptMarmotInvite(invite.id);
      router.push({ pathname: "/marmot/[id]", params: { id } });
    } catch (e) {
      toast(t("参加できませんでした：{reason}", { reason: message(e) }), "error");
    } finally {
      setBusy(false);
    }
  };
  const decline = () =>
    Alert.alert(t("この招待を断りますか？"), t("この端末から招待を消します。参加したくなったら、もう一度招待してもらってください"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("断る"), style: "destructive", onPress: () => void declineMarmotInvite(invite.id).catch((e) => toast(message(e), "error")) },
    ]);
  return (
    <View className="gap-[10px] rounded-[18px] border border-accent/40 bg-soft p-[12px]" testID={`marmot-invite-${invite.id}`}>
      <View className="flex-row items-center gap-[10px]">
        <Avatar pubkey={invite.from} size={36} />
        <View className="flex-1 gap-[1px]">
          <Txt className="text-[15px] font-bold" numberOfLines={1}>
            {invite.name}
          </Txt>
          <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
            {t("{name} からの招待 · {time}", { name: from, time: relativeTime(Math.floor(invite.at / 1000)) })}
          </Txt>
        </View>
      </View>
      {invite.description ? (
        <Txt tone="sub" className="text-[12.5px] leading-[19px]" numberOfLines={3}>
          {invite.description}
        </Txt>
      ) : null}
      {!invite.previewed ? (
        <View className="gap-[8px]">
          <Txt tone="sub" className="text-[12px] leading-[18px]">
            {t("フォローしていない人からの招待です。開くと、グループの名前と説明を読みます")}
          </Txt>
          <View className="flex-row gap-[8px]">
            <Button label={t("断る")} disabled={busy} onPress={decline} />
            <Button label={busy ? t("開いています…") : t("招待を開く")} disabled={busy} onPress={() => void open()} style={{ flex: 1 }} />
          </View>
        </View>
      ) : invite.joinable ? (
        <View className="flex-row gap-[8px]">
          <Button label={t("断る")} disabled={busy} onPress={decline} />
          <Button variant="primary" icon="check" label={busy ? t("参加しています…") : t("参加する")} accessibilityLabel={t("{name} に参加する", { name: invite.name })} disabled={busy} onPress={() => void join()} style={{ flex: 1 }} />
        </View>
      ) : (
        <View className="gap-[8px]">
          <Txt tone="sub" className="text-[12px] leading-[18px]">
            {t("この招待は、もうこの端末では開けません（宛先の鍵パッケージが入れ替わりました）。もう一度招待してもらってください")}
          </Txt>
          <Button label={t("招待を消す")} onPress={() => void declineMarmotInvite(invite.id)} />
        </View>
      )}
    </View>
  );
}

function GroupRow({ group }: { group: MarmotGroup }) {
  // 未読の数（DM の一覧と同じ印で出す）
  const count = useMarmot((s) => s.unread[group.id] ?? 0);
  const unread = count > 0;
  const last = useMarmot((s) => s.last[group.id]);
  const sender = useProfileValue(last?.sender ?? "");
  const state = group.status === "removed" ? t("外されました") : group.status === "disbanded" ? t("解散しました") : !group.supported ? t("古い形のグループ（読み書きできません）") : null;
  const line = state ?? (last ? t("{name}：{text}", { name: displayName(sender, last.sender), text: last.text }) : group.description || t("{n} 人", { n: group.members.length }));
  return (
    // DM の会話の行（(tabs)/dm.tsx の ConversationRow）と同じ大きさ・同じ未読の出し方
    <RowPress
      accessibilityRole="link"
      accessibilityLabel={t("グループ {name}", { name: group.name }) + (unread ? t("（未読あり）") : "")}
      onPress={() => router.push({ pathname: "/marmot/[id]", params: { id: group.id } })}
      className="flex-row items-center gap-[12px] px-[16px] py-[9px]"
    >
      <GroupAvatar group={group} size={56} />
      <View className="min-w-0 flex-1 gap-[2px]">
        <View className="flex-row items-center gap-[6px]">
          <Txt className={`shrink text-[16px] ${unread ? "font-bold" : ""}`} numberOfLines={1}>
            {group.name}
          </Txt>
          <Txt tone="sub" className="shrink-0 text-[11.5px]">
            {t("{n} 人", { n: group.members.length })}
          </Txt>
        </View>
        <View className="flex-row items-center gap-[4px]">
          <Txt tone={unread ? "fg" : "sub"} className={`shrink text-[14px] ${unread ? "font-bold" : ""}`} numberOfLines={1}>
            {line}
          </Txt>
          {last && !state ? (
            <RelativeTime at={last.at} prefix=" · " tone={unread ? "fg" : "sub"} className={`shrink-0 text-[14px] ${unread ? "font-bold" : ""}`} />
          ) : null}
        </View>
      </View>
      {count > 0 ? <CountBadge n={count} /> : null}
    </RowPress>
  );
}

/** 招待を受け取れる状態か（鍵パッケージを出せたか）。出せなかったときは、わけと「もう一度」 */
function KeyPackageStatus() {
  const state = useMarmot((s) => s.keyPackage);
  const reason = useMarmot((s) => s.keyPackageError);
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    const ok = await ensureKeyPackage();
    setBusy(false);
    toast(ok ? t("招待を受け取れるようになりました") : t("まだ出せませんでした"), ok ? "ok" : "error");
  };
  if (state === "failed")
    return (
      <View testID="marmot-keypackage-failed" className="gap-[8px] rounded-[16px] border border-hot/40 bg-panel p-[12px]">
        <View className="flex-row items-center gap-[8px]">
          <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-hot/15">
            <Icon name="key" size={15} tone="hot" />
          </View>
          <Txt className="flex-1 text-[14px] font-bold">{t("まだ招待を受け取れません")}</Txt>
        </View>
        <Txt tone="sub" className="text-[12.5px] leading-[19px]">
          {t("招待に使う「鍵パッケージ」をリレーに出せませんでした。グループを作ることはできます")}
        </Txt>
        {reason ? (
          <Txt tone="sub" className="rounded-[10px] bg-chip px-[10px] py-[6px] text-[11.5px] leading-[17px]" selectable>
            {reason}
          </Txt>
        ) : null}
        <Button size="sm" icon="key" label={busy ? t("出しています…") : t("もう一度出す")} disabled={busy} onPress={() => void retry()} style={{ alignSelf: "flex-start" }} />
      </View>
    );
  const ready = state === "published";
  return (
    <View testID={ready ? "marmot-keypackage-ok" : "marmot-keypackage-pending"} className="flex-row items-center gap-[8px] px-[4px]">
      <Icon name={ready ? "check" : "clock"} size={14} tone={ready ? "accent" : "sub"} />
      <Txt tone="sub" className="flex-1 text-[12px]">
        {ready ? t("招待を受け取れる状態です") : t("招待を受け取れるように準備しています…")}
      </Txt>
    </View>
  );
}

/** まだグループがないとき：作るか、招待してもらう（招待してもらうには自分の npub を伝える） */
function NoGroups({ me, onCreate }: { me: string; onCreate: () => void }) {
  const copy = async () => {
    await Clipboard.setStringAsync(nip19.npubEncode(me));
    toast(t("npub をコピーしました"));
  };
  return (
    <View className="mx-[12px] mt-[4px] items-center gap-[10px] rounded-[20px] bg-chip px-[18px] pb-[18px] pt-[14px]">
      <MascotEmpty scene="empty" />
      <Txt round className="text-center text-[16px]">
        {t("まだグループがありません")}
      </Txt>
      <Txt tone="sub" className="text-center text-[12.5px] leading-[19px]">
        {t("グループを作るか、Marmot に対応したアプリ（White Noise など）を使っている人から招待してもらいましょう")}
      </Txt>
      <View className="w-full gap-[8px] pt-[4px]">
        <Button variant="primary" icon="plus" label={t("グループを作る")} onPress={onCreate} style={{ height: 42 }} />
        <Button icon="copy" label={t("招待してもらうための npub をコピー")} onPress={() => void copy()} style={{ height: 38 }} />
      </View>
    </View>
  );
}

export default function MarmotScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const phase = useMarmot((s) => s.phase);
  const error = useMarmot((s) => s.error);
  const groups = useMarmot((s) => s.groups);
  const invites = useMarmot((s) => s.invites);
  const last = useMarmot((s) => s.last);
  // 招待（Welcome）は、自分の DM 用リレー（kind 10050）に届く
  const inbox = useNDKSessionEvent(NDKKind.DirectMessageReceiveRelayList);
  const hasInbox = !!inbox && inbox.tags.some((t) => t[0] === "relay" && t[1]);
  const [busy, setBusy] = useState(false);
  const [showStrangers, setShowStrangers] = useState(false);
  // はじめた・やめたあとに描き直す（印は端末の置き場にあり、置き場は変化を知らせない）
  const [, bump] = useState(0);
  const on = isMarmotOn(me);

  const start = async () => {
    if (!me) return;
    if (!canSign) return explainReadonly();
    setBusy(true);
    try {
      await enableMarmot(me);
      bump((n) => n + 1);
    } catch (e) {
      toast(t("はじめられませんでした：{reason}", { reason: message(e) }), "error");
    } finally {
      setBusy(false);
    }
  };
  const stop = () =>
    Alert.alert(
      t("グループチャットをやめますか？"),
      t("公開した鍵パッケージを取り消し、この端末のグループと履歴を全部消します。グループからは抜けないので、抜けたいグループは先に抜けてください"),
      [
        { text: t("やめない"), style: "cancel" },
        {
          text: t("やめて消す"),
          style: "destructive",
          onPress: () =>
            void (async () => {
              if (!me) return;
              // 失敗したときは「やめました」を出さない
              try {
                await disableMarmot(me);
                bump((n) => n + 1);
                toast(t("グループチャットをやめました"));
              } catch (e) {
                toast(message(e), "error");
              }
            })(),
        },
      ],
    );

  const create = () => (canSign ? router.push("/marmot/new") : explainReadonly());
  const known = invites.filter((i) => isFollowing(i.from));
  const strangers = invites.filter((i) => !isFollowing(i.from));
  const list = Object.values(groups).sort((a, b) => (last[b.id]?.at ?? 0) - (last[a.id]?.at ?? 0) || a.name.localeCompare(b.name));

  return (
    <ScreenFrame>
      <Window
        title={t("グループチャット")}
        status={on ? t("端から端まで暗号化") : undefined}
        onClose={goBack}
        right={
          on && phase === "ready" ? (
            <Button size="sm" icon="plus" label={t("作る")} accessibilityLabel={t("グループチャットを作る")} onPress={create} />
          ) : undefined
        }
      >
        {!me ? (
          <EmptyState title={t("ログインすると使えます")} />
        ) : !on ? (
          <Intro onStart={() => void start()} busy={busy} />
        ) : phase === "error" ? (
          <EmptyState title={t("グループチャットを読み込めませんでした")} body={error ?? undefined} action={{ label: t("もう一度"), onPress: () => void start() }} />
        ) : phase !== "ready" ? (
          <SkeletonRows count={4} />
        ) : (
          <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
            <View className="gap-[10px] px-[12px] pt-[12px]">
              <CompatNotice compact />
              <KeyPackageStatus />
              {canSign && !hasInbox ? (
                <View className="gap-[8px] rounded-[16px] border border-line bg-panel p-[12px]">
                  <View className="flex-row items-center gap-[8px]">
                    <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-soft">
                      <Icon name="mail" size={15} tone="accent" />
                    </View>
                    <Txt className="flex-1 text-[14px] font-bold">{t("招待の届く先が決まっていません")}</Txt>
                  </View>
                  <Txt tone="sub" className="text-[12.5px] leading-[19px]">
                    {t("DM を受け取るリレーを公開していないので、ほかの人からの招待が届かないことがあります（招待は、DM と同じリレーに届きます）")}
                  </Txt>
                  <Button size="sm" label={t("DM を受け取るリレーを決める")} onPress={() => router.push({ pathname: "/settings", params: { section: "dmRelays" } })} style={{ alignSelf: "flex-start" }} />
                </View>
              ) : null}
            </View>
            {known.length > 0 ? (
              <View className="gap-[10px] px-[12px] pt-[16px]">
                <Txt tone="sub" className="text-[12px] font-bold">
                  {t("届いた招待")}
                </Txt>
                {known.map((i) => (
                  <InviteCard key={i.id} invite={i} canSign={canSign} />
                ))}
              </View>
            ) : null}
            {strangers.length > 0 ? (
              <View className="gap-[10px] px-[12px] pt-[12px]">
                <Button
                  size="sm"
                  icon={showStrangers ? "chevron-down" : "chevron-right"}
                  label={t("フォローしていない人からの招待（{n}）", { n: strangers.length })}
                  accessibilityLabel={t("フォローしていない人からの招待（{n}）", { n: strangers.length })}
                  onPress={() => setShowStrangers((v) => !v)}
                  style={{ alignSelf: "flex-start" }}
                />
                {showStrangers ? (
                  <>
                    <Txt tone="sub" className="text-[11.5px] leading-[17px]">
                      {t("知らない人からの招待は、たたんでいます。参加すると、そのグループの人たちにあなたの公開鍵がわかります")}
                    </Txt>
                    {strangers.map((i) => (
                      <InviteCard key={i.id} invite={i} canSign={canSign} />
                    ))}
                  </>
                ) : null}
              </View>
            ) : null}
            <View className="pt-[16px]">
              {list.length === 0 ? (
                <NoGroups me={me} onCreate={create} />
              ) : (
                <>
                  <Txt tone="sub" className="px-[16px] pb-[4px] text-[12px] font-bold">
                    {t("グループ（{n}）", { n: list.length })}
                  </Txt>
                  {list.map((g) => (
                    <GroupRow key={g.id} group={g} />
                  ))}
                </>
              )}
            </View>
            {/* 全部消す操作なので、一覧から離して、ふつうのボタンとちがう形で置く */}
            <View className="mx-[16px] mt-[40px] items-center border-t border-line pt-[12px]">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("グループチャットをやめる")}
                hitSlop={8}
                onPress={stop}
                style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
                className="min-h-[36px] justify-center"
              >
                <Txt tone="hot" className="text-center text-[12.5px]">
                  {t("グループチャットをやめて、この端末から消す…")}
                </Txt>
              </Pressable>
            </View>
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
