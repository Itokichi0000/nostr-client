// NIP-29 group conversation. Saved rooms are not proof of membership.
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, ScrollView, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { AttachmentStrip, useAttachments } from "@/components/compose/Attachments";
import { EmojiPicker, resolveChoice, type EmojiChoice } from "@/components/EmojiPicker";
import { TopicThread } from "@/components/group/TopicThread";
import { closeSheet, openSheet } from "@/components/overlay/ActionSheet";
import { GroupMessageContent } from "@/components/group/GroupMessageContent";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { clockTime, displayName } from "@/lib/format";
import { belongsToGroup, deletedByAdmins, isConfirmedMember, reactionLabel, replyParentId, roomEmojis, threadMessages, threadRootId, groupReactionMap, videoTimeLabel, withPin } from "@/lib/groupChatModel";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { approveGroupRelay, deleteGroupEvent, GROUP_CHAT, GROUP_JOIN, GROUP_LEAVE, groupHost, groupKey, isKnownGroupRelay, joinGroup, leaveGroup, removeGroupUser, sendGroupMessage, sendGroupReaction, setGroupUserRoles, updateGroupPins, useGroup, useGroupChat, useMyGroups, useWatchMyGroups, type GroupRef } from "@/nostr/groups29";
import { topicTitle, useGroupTopics } from "@/nostr/topics";
import { useMutedPubkeys } from "@/nostr/mute";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

const NO_REACTIONS: NDKEvent[] = [];

const Message = memo(function Message({ event, mine, showName, reactions, parentText, canWrite, pinned, canModerate, onReply, onLike, onPick, onMore, onThread, onTimecode }: {
  event: NDKEvent; mine: boolean; showName: boolean; reactions: NDKEvent[];
  parentText?: string; canWrite: boolean; pinned: boolean; canModerate: boolean; onReply: (e: NDKEvent) => void; onLike: (e: NDKEvent) => void;
  onPick: (e: NDKEvent) => void; onMore: (e: NDKEvent, name: string) => void;
  onThread: (e: NDKEvent) => void; onTimecode: (e: NDKEvent, time: number, url: string) => void;
}) {
  const profile = useProfileValue(event.pubkey);
  const name = displayName(profile, event.pubkey);
  if (event.kind === GROUP_JOIN || event.kind === GROUP_LEAVE) return (
    <Txt tone="sub" className="self-center py-[4px] text-[11.5px]">
      {event.kind === GROUP_JOIN ? t("{name} が参加を申請しました", { name }) : t("{name} が退出を申請しました", { name })}
    </Txt>
  );
  const tally = new Map<string, { n: number; url?: string }>();
  for (const r of reactions) {
    const l = reactionLabel(r);
    if (!l) continue;
    const cur = tally.get(l.label);
    tally.set(l.label, { n: (cur?.n ?? 0) + 1, url: cur?.url ?? l.url });
  }
  const time = videoTimeLabel(event.tagValue("video-t"));
  return (
    <View className={`flex-row gap-[8px] ${mine ? "flex-row-reverse" : ""}`} style={{ marginTop: showName ? 8 : 2 }}>
      <View style={{ width: 30 }}>
        {showName && !mine ? <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィール", { name })} onPress={() => router.push(`/user/${event.pubkey}`)}><Avatar pubkey={event.pubkey} size={30} /></Pressable> : null}
      </View>
      <View className={`max-w-[82%] gap-[4px] ${mine ? "items-end" : "items-start"}`}>
        {showName && !mine ? <Txt tone="sub" className="text-[11.5px] font-bold">{name}</Txt> : null}
        <View className={`gap-[5px] rounded-[18px] px-[12px] py-[8px] ${mine ? "rounded-br-[6px] bg-soft" : "rounded-bl-[6px] bg-chip"}`}>
          {parentText ? <Pressable accessibilityRole="button" accessibilityLabel={t("返信元のスレッドを開く")} onPress={() => onThread(event)}><Txt tone="sub" className="border-l-2 border-accent pl-[6px] text-[11px]" numberOfLines={2}>↪ {time !== null ? `@${time} · ` : ""}{parentText}</Txt></Pressable> : null}
          <GroupMessageContent event={event} onTimecode={canWrite ? (time, url) => onTimecode(event, time, url) : undefined} />
        </View>
        <View className="flex-row flex-wrap items-center gap-[8px]">
          {canWrite ? <Pressable accessibilityRole="button" accessibilityLabel={t("返信する")} hitSlop={8} onPress={() => onReply(event)} className="py-[6px]"><Txt tone="sub" className="text-[11px]">{t("返信")}</Txt></Pressable> : null}
          {canWrite ? <Pressable accessibilityRole="button" accessibilityLabel={t("いいねする")} hitSlop={8} onPress={() => onLike(event)} className="py-[6px]"><Txt tone="sub" className="text-[11px]">{t("♡ いいね")}</Txt></Pressable> : null}
          {canWrite ? <Pressable accessibilityRole="button" accessibilityLabel={t("リアクションを選ぶ")} hitSlop={8} onPress={() => onPick(event)} className="py-[6px]"><Icon name="smile" size={14} tone="sub" /></Pressable> : null}
          <Pressable accessibilityRole="button" accessibilityLabel={t("スレッドを開く")} hitSlop={8} onPress={() => onThread(event)} className="py-[6px]"><Txt tone="sub" className="text-[11px]">{t("スレッド")}</Txt></Pressable>
          {canModerate ? <Pressable accessibilityRole="button" accessibilityLabel={t("管理のメニュー")} hitSlop={8} onPress={() => onMore(event, name)} className="py-[6px]"><Icon name="more" size={15} tone="sub" /></Pressable> : null}
          {pinned ? <View accessibilityLabel={t("ピン留め中")} className="flex-row items-center"><Icon name="pin" size={12} tone="accent" /></View> : null}
          {[...tally].map(([emoji, { n, url }]) => (
            <View key={emoji} accessibilityLabel={t("{emoji} {n} 件", { emoji, n })} className="flex-row items-center gap-[3px] rounded-full bg-chip px-[7px] py-[2px]">
              {url ? <Image source={url} style={{ width: 16, height: 16 }} contentFit="contain" transition={0} /> : <Txt className="text-[11px]">{emoji}</Txt>}
              <Txt className="text-[11px]">{n}</Txt>
            </View>
          ))}
          <Txt tone="sub" className="text-[10.5px]">{clockTime(event.created_at ?? 0)}</Txt>
        </View>
      </View>
    </View>
  );
});

/** 部屋の上の札：「チャット」と、部屋の話題（kind 11）をチャンネルとして。いちばん右は話題の一覧 */
function ChannelStrip({ channels, selected, onSelect, onList }: { channels: NDKEvent[]; selected: string | null; onSelect: (id: string | null) => void; onList: () => void }) {
  const chip = (on: boolean) => `h-[32px] flex-row items-center gap-[5px] rounded-full px-[12px] ${on ? "bg-accent" : "bg-chip"}`;
  return (
    <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" className="border-b border-line" style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 10, paddingVertical: 7 }}>
      <Pressable accessibilityRole="tab" accessibilityState={{ selected: selected === null }} aria-selected={selected === null} accessibilityLabel={t("チャンネル：チャット")} onPress={() => onSelect(null)} className={chip(selected === null)}>
        <Txt tone={selected === null ? "panel" : "fg"} className="text-[12.5px] font-bold">{t("# チャット")}</Txt>
      </Pressable>
      {channels.map((e) => {
        const title = topicTitle(e);
        const on = selected === e.id;
        return (
          <Pressable key={e.id} accessibilityRole="tab" accessibilityState={{ selected: on }} aria-selected={on} accessibilityLabel={t("チャンネル：{title}", { title })} onPress={() => onSelect(e.id)} className={chip(on)} style={{ maxWidth: 180 }}>
            <Txt tone={on ? "panel" : "fg"} className="shrink text-[12.5px] font-bold" numberOfLines={1}>{`# ${title}`}</Txt>
          </Pressable>
        );
      })}
      <Pressable accessibilityRole="button" accessibilityLabel={t("この部屋の話題（スレッド）を見る")} onPress={onList} className="h-[32px] flex-row items-center gap-[4px] rounded-full border border-line px-[10px]">
        <Icon name="list" size={14} tone="accent" />
        <Txt tone="accent" className="text-[12.5px] font-bold">{channels.length > 0 ? t("話題の一覧") : t("話題（スレッド）")}</Txt>
      </Pressable>
    </ScrollView>
  );
}

/** ピン留めした発言（リレーの 39005）。部屋の上の帯。押すとその発言のスレッドを開く */
function PinnedBand({ pins, byId, muted, onOpen }: { pins: string[]; byId: Map<string, NDKEvent>; muted: Set<string>; onOpen: (e: NDKEvent) => void }) {
  if (pins.length === 0) return null;
  return (
    <View className="gap-[2px] border-b border-line bg-soft px-[12px] py-[6px]">
      {pins.slice(0, 3).map((id) => {
        const e = byId.get(id);
        const text = !e ? t("まだ読み込んでいない発言") : muted.has(e.pubkey) ? t("ミュートした人の発言") : (e.content || t("添付")).slice(0, 200).replace(/\s+/g, " ").slice(0, 120);
        return (
          <Pressable key={id} accessibilityRole="button" accessibilityLabel={t("ピン留め：{text}", { text })} disabled={!e} onPress={() => e && onOpen(e)} className="flex-row items-center gap-[6px] py-[3px]">
            <Icon name="pin" size={13} tone="accent" />
            <Txt className="flex-1 text-[12.5px]" numberOfLines={1}>{text}</Txt>
          </Pressable>
        );
      })}
      {pins.length > 3 ? <Txt tone="sub" className="text-[11px]">{t("ほか {n} 件", { n: pins.length - 3 })}</Txt> : null}
    </View>
  );
}

function GroupConversation({ groupRef, me }: { groupRef: GroupRef; me: string | null }) {
  const { colors } = useTheme();
  const canSign = useCanSign();
  useWatchMyGroups(me);
  const { group, members, admins, roles, roleNames, pins: relayPins, pinsAt, loading: loadingGroup } = useGroup(groupRef);
  const chat = useGroupChat(groupRef);
  const topics = useGroupTopics(groupRef);
  /** いま選んでいるチャンネル（話題の id。null は部屋のチャット） */
  const [channel, setChannel] = useState<string | null>(null);
  /** 送ったピン留めの一覧（リレーが 39005 を作り直すまで先に出す） */
  const [localPins, setLocalPins] = useState<{ ids: string[]; at: number } | null>(null);
  const muted = useMutedPubkeys();
  const saved = useMyGroups((s) => s.owner === me && s.list.some((g) => groupKey(g) === groupKey(groupRef)));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<NDKEvent | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<{ time: number; url: string } | null>(null);
  const locked = useRef(false);
  const pendingLikes = useRef(new Set<string>());
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const attachments = useAttachments(usePrefs((s) => s.mediaServer));
  const name = group?.name ?? groupRef.name ?? groupRef.id;
  const member = isConfirmedMember(me, members, admins);
  const canWrite = canSign && member && !!group && !loadingGroup;
  const permission = useRef(canWrite);
  useEffect(() => { permission.current = canWrite; }, [canWrite]);
  const current = () => live.current && useAccount.getState().pubkey === me;
  const canAct = () => current() && permission.current;
  const isAdmin = canSign && !!me && admins.includes(me);
  const adminSet = useMemo(() => new Set(admins), [admins]);
  // 管理者が消した発言（kind 9005）は出さない
  const deleted = useMemo(() => deletedByAdmins(chat.deletions, adminSet, groupRef.id), [chat.deletions, adminSet, groupRef.id]);
  const messages = useMemo(() => chat.messages.filter((e) => belongsToGroup(e, groupRef.id) && !deleted.has(e.id)), [chat.messages, groupRef.id, deleted]);
  const pins = localPins && localPins.at > pinsAt ? localPins.ids : relayPins;
  const pinSet = useMemo(() => new Set(pins), [pins]);
  const emojis = useMemo(() => roomEmojis([...messages, ...chat.reactions], groupRef.id, muted), [messages, chat.reactions, groupRef.id, muted]);
  const channels = useMemo(() => topics.topics.filter((e) => !muted.has(e.pubkey)).slice(0, 12), [topics.topics, muted]);
  const byId = useMemo(() => new Map(messages.map((e) => [e.id, e])), [messages]);
  const rows = useMemo(() => (threadId ? threadMessages(messages, threadId) : messages).filter((e) => !muted.has(e.pubkey)).slice().reverse(), [messages, threadId, muted]);
  const reactionMap = useMemo(() => groupReactionMap(chat.reactions, messages.filter((e) => e.kind === GROUP_CHAT), groupRef.id, muted), [messages, chat.reactions, groupRef.id, muted]);
  const cannotSend = !canWrite || busy || attachments.uploading > 0 || attachments.failed > 0 || (!text.trim() && attachments.done.length === 0);
  const showError = (e: unknown) => { if (current()) toast(e instanceof Error ? e.message : t("操作に失敗しました"), "error"); };

  const send = async () => {
    if (!canAct() || cannotSend || locked.current) return;
    locked.current = true;
    setBusy(true);
    const submitted = text;
    const sentItems = [...attachments.items];
    try {
      await sendGroupMessage(groupRef, submitted, messages, { replyTo: reply, attachments: attachments.done, videoTime: anchor?.time, videoUrl: anchor?.url });
      if (!current()) return;
      setText((value) => value === submitted ? "" : value);
      setReply(null); setAnchor(null);
      for (const item of sentItems) attachments.remove(item.key);
      feedback.send();
    } catch (e) { showError(e); }
    finally { locked.current = false; if (current()) setBusy(false); }
  };
  const like = async (event: NDKEvent) => {
    if (!canAct() || pendingLikes.current.has(event.id)) return;
    if ((reactionMap.get(event.id) ?? []).some((r) => r.pubkey === me && (!r.content || r.content === "+"))) return;
    pendingLikes.current.add(event.id);
    try { await sendGroupReaction(groupRef, event, messages); if (current()) feedback.tap(); }
    catch (e) { pendingLikes.current.delete(event.id); showError(e); }
    // Keep successful IDs locally: a relay echo/render may arrive after the publish ACK.
  };
  const react = async (event: NDKEvent, choice: EmojiChoice) => {
    if (!canAct()) return;
    try {
      const { content, emoji } = await resolveChoice(choice);
      if ((reactionMap.get(event.id) ?? []).some((r) => r.pubkey === me && (r.content || "+") === content)) return;
      await sendGroupReaction(groupRef, event, messages, content, emoji);
      if (current()) feedback.tap();
    } catch (e) { showError(e); }
  };
  const pick = (event: NDKEvent) => {
    if (!canAct()) return;
    openSheet({
      title: t("リアクション"),
      header: <EmojiPicker height={300} lead={{ label: t("この部屋の絵文字"), list: emojis }} onPick={(c) => closeSheet(() => void react(event, c))} />,
      items: [],
    });
  };
  /** 管理の操作：確かめてから送る。できるかどうかはリレーが決める（断られたら、リレーのわけを出す） */
  const confirmThen = (title: string, body: string, label: string, run: () => Promise<void>, done: string) =>
    Alert.alert(title, body, [
      { text: t("やめる"), style: "cancel" },
      { text: label, style: "destructive", onPress: () => { void (async () => {
        if (!current()) return;
        try { await run(); if (current()) { toast(done); feedback.tap(); } }
        catch (e) { showError(e); }
      })(); } },
    ]);
  const togglePin = (event: NDKEvent) => {
    const on = !pinSet.has(event.id);
    const next = withPin(pins, event.id, on);
    confirmThen(on ? t("この発言をピン留めしますか？") : t("ピン留めを外しますか？"), t("部屋の上に出る一覧が、メンバー全員の画面で変わります"), on ? t("ピン留めする") : t("外す"), async () => {
      await updateGroupPins(groupRef, next);
      setLocalPins({ ids: next, at: Math.max(Math.floor(Date.now() / 1000), pinsAt + 1) });
    }, on ? t("ピン留めしました") : t("ピン留めを外しました"));
  };
  const chooseRole = (event: NDKEvent, name: string) => {
    const current = roles.get(event.pubkey) ?? [];
    const names = roleNames.length > 0 ? roleNames : ["admin", "moderator"];
    openSheet({
      title: t("{name} の役", { name }),
      items: [
        ...names.map((role) => ({
          label: role,
          icon: (current.includes(role) ? "check" : "award") as "check" | "award",
          hint: current.includes(role) ? t("いまの役") : undefined,
          onPress: () => confirmThen(t("{name} に「{role}」の役を付けますか？", { name, role }), t("できることは、部屋のリレーの決まりで変わります"), t("役を付ける"), () => setGroupUserRoles(groupRef, event.pubkey, [role]), t("役を付けました")),
        })),
        ...(current.length > 0 ? [{ label: t("役を外す（メンバーのまま）"), icon: "minus" as const, onPress: () => confirmThen(t("{name} の役を外しますか？", { name }), t("部屋のメンバーのままです"), t("役を外す"), () => setGroupUserRoles(groupRef, event.pubkey, []), t("役を外しました")) }] : []),
      ],
    });
  };
  const more = (event: NDKEvent, name: string) => {
    if (!isAdmin || !current()) return;
    const other = event.pubkey !== me;
    openSheet({
      title: t("管理のメニュー"),
      items: [
        { label: pinSet.has(event.id) ? t("ピン留めを外す") : t("ピン留めする"), icon: "pin", onPress: () => closeSheet(() => togglePin(event)) },
        { label: t("発言を消す（管理者）"), icon: "trash", tone: "hot", hint: t("リレーによっては残ることがあります"), onPress: () => closeSheet(() => confirmThen(t("この発言を消しますか？"), t("部屋のメンバー全員の画面から消えます。リレーによっては残ることがあります"), t("消す"), async () => { await deleteGroupEvent(groupRef, event.id); }, t("発言を消しました"))) },
        ...(other ? [
          { label: t("役を付ける…"), icon: "award" as const, onPress: () => closeSheet(() => chooseRole(event, name)) },
          { label: t("この人を部屋から外す"), icon: "user-x" as const, tone: "hot" as const, onPress: () => closeSheet(() => confirmThen(t("{name} を部屋から外しますか？", { name }), t("この部屋に書けなくなります（リレーの決まりによっては、また参加を申請できます）"), t("外す"), () => removeGroupUser(groupRef, event.pubkey), t("部屋から外しました"))) },
        ] : []),
      ],
    });
  };
  // 行に渡す操作は同じ関数のまま（Message の memo を効かせる。文字を打つたび・新着のたびに全部の行を描き直していた）
  const latest = useRef({ like, byId, pick, more });
  useEffect(() => { latest.current = { like, byId, pick, more }; });
  const onReply = useCallback((item: NDKEvent) => { setReply(item); setAnchor(null); }, []);
  const onLike = useCallback((item: NDKEvent) => void latest.current.like(item), []);
  const onPick = useCallback((item: NDKEvent) => latest.current.pick(item), []);
  const onMore = useCallback((item: NDKEvent, name: string) => latest.current.more(item, name), []);
  const onThread = useCallback((item: NDKEvent) => setThreadId(threadRootId(item, latest.current.byId)), []);
  const onTimecode = useCallback((item: NDKEvent, time: number, url: string) => { setReply(item); setAnchor({ time, url }); }, []);
  const chooseMedia = () => {
    if (!canAct() || locked.current) return;
    Alert.alert(t("ファイルの公開について"), t("選んだ画像・動画は、送信ボタンを押す前に公開Blossomサーバーへアップロードされます。非公開の部屋でもファイル自体は暗号化されません。機密ファイルは添付しないでください。"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("確認して選ぶ"), onPress: () => { void (async () => {
        if (!canAct() || locked.current) return;
        try { const picked = await pickMedia(); if (canAct() && !locked.current) attachments.add(picked); }
        catch (e) { showError(e); }
      })(); } },
    ]);
  };
  const join = async () => {
    if (!group || !canSign || locked.current || !current()) return;
    locked.current = true; setBusy(true);
    try { await joinGroup(group); if (current()) toast(t("参加を申請しました。リレーからの参加確認を待っています")); }
    catch (e) { showError(e); }
    finally { locked.current = false; if (current()) setBusy(false); }
  };
  const leave = () => Alert.alert(t("この部屋から退出しますか？"), undefined, [
    { text: t("やめる"), style: "cancel" },
    { text: t("退出する"), style: "destructive", onPress: () => { void (async () => {
      if (locked.current || !current()) return;
      locked.current = true; setBusy(true);
      try { await leaveGroup(groupRef); if (current()) goBack(); }
      catch (e) { showError(e); }
      finally { locked.current = false; if (current()) setBusy(false); }
    })(); } },
  ]);

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window title={name} status={`${groupHost(groupRef.relay)} · ${group ? (group.isPublic ? t("公開") : t("閲覧制限あり・E2EEではありません")) : t("部屋情報を確認中")}`} onClose={goBack}
          right={saved || member ? <Pressable accessibilityRole="button" accessibilityLabel={t("退出する")} disabled={busy} hitSlop={8} onPress={leave}><Icon name="user-x" size={19} tone="sub" /></Pressable> : undefined}>
          {/* Amethyst・記事と予定：題のついた話（NIP-7D の話題。Flotilla・Chachi と同じもの） */}
          {/* 話題（kind 11）をチャンネルとして上に並べる。選ぶと、その話題の返信だけを出す */}
          {threadId ? null : <ChannelStrip channels={channels} selected={channel} onSelect={(id) => { setChannel(id); setReply(null); setAnchor(null); }} onList={() => router.push({ pathname: "/group-topics", params: { id: groupRef.id, relay: groupRef.relay, name } })} />}
          {channel ? <TopicThread key={channel} room={groupRef} topicId={channel} compact /> : <>
          {threadId ? null : <PinnedBand pins={pins} byId={byId} muted={muted} onOpen={(e) => setThreadId(threadRootId(e, byId))} />}
          {threadId ? <View className="gap-[6px] border-b border-line bg-soft p-[10px]"><Button label={t("部屋の全メッセージに戻る")} onPress={() => { setThreadId(null); setReply(null); setAnchor(null); }} /><Txt tone="sub" className="text-[11px]">{t("スレッド表示（読み込み済みの履歴内）")}</Txt></View> : null}
          <FlatList data={rows} inverted keyExtractor={(e) => e.id} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 10 }}
            renderItem={({ item, index }) => {
              const older = rows[index + 1];
              const parentId = replyParentId(item);
              const parent = parentId ? byId.get(parentId) : undefined;
              return <Message event={item} mine={item.pubkey === me} showName={!older || older.pubkey !== item.pubkey || (item.created_at ?? 0) - (older.created_at ?? 0) > 600 || older.kind !== item.kind}
                reactions={reactionMap.get(item.id) ?? NO_REACTIONS} parentText={parentId ? (parent && !muted.has(parent.pubkey) ? parent.content || t("添付への返信") : t("返信元は非表示または未取得です")) : undefined}
                canWrite={canWrite && !busy && item.kind === GROUP_CHAT} pinned={pinSet.has(item.id)} canModerate={isAdmin && item.kind === GROUP_CHAT}
                onReply={onReply} onLike={onLike} onPick={onPick} onMore={onMore} onThread={onThread} onTimecode={onTimecode} />;
            }}
            ListEmptyComponent={<View style={{ transform: [{ scaleY: -1 }] }}><EmptyState title={chat.loading ? t("メッセージを読み込み中…") : t("表示できる発言がありません")} body={threadId ? t("返信元や古い履歴が未取得の可能性があります") : group?.about || t("最初のひとことをどうぞ")} /></View>} />
          {canWrite ? <View className="border-t border-line">
            {reply ? <View className="flex-row items-center gap-[8px] bg-soft px-[12px] py-[7px]"><Txt tone="sub" className="flex-1 text-[12px]" numberOfLines={1}>↪ {anchor ? `@${videoTimeLabel(String(Math.floor(anchor.time))) ?? "0:00"} · ` : ""}{reply.content || t("添付への返信")}</Txt><Button label={t("解除")} size="sm" disabled={busy} onPress={() => { setReply(null); setAnchor(null); }} /></View> : null}
            {threadId && !reply ? <Txt tone="sub" className="px-[12px] py-[4px] text-[11px]">{t("返信したいメッセージの「返信」を押してください。未選択なら部屋への通常投稿になります。")}</Txt> : null}
            <AttachmentStrip att={attachments} />
            <View className="flex-row items-end gap-[8px] px-[10px] py-[8px]">
              <Pressable accessibilityRole="button" accessibilityLabel={t("画像・動画を添付")} disabled={busy} onPress={chooseMedia} className="h-[44px] w-[36px] items-center justify-center"><Icon name="image" size={21} tone="sub" /></Pressable>
              <TextInput value={text} onChangeText={setText} editable={!busy} multiline maxLength={12000} placeholder={t("{name} に書く", { name })} placeholderTextColor={colors.sub} accessibilityLabel={t("部屋に書く")} underlineColorAndroid="transparent" className="max-h-[120px] min-h-[44px] flex-1 rounded-[21px] bg-chip px-[14px] py-[10px] text-[15px]" style={{ color: colors.fg, outlineStyle: "none" } as object} />
              <Pressable accessibilityRole="button" accessibilityLabel={t("発言する")} disabled={cannotSend} onPress={() => void send()} className="h-[44px] w-[44px] items-center justify-center rounded-full bg-accent" style={{ opacity: cannotSend ? 0.5 : 1 }}><Icon name="send" size={18} tone="panel" /></Pressable>
            </View>
          </View> : <View className="gap-[8px] border-t border-line p-[12px]">
            <Txt tone="sub" className="text-[12px]">{!canSign ? t("投稿するには署名方式でログインしてください") : loadingGroup ? t("参加情報を確認中です") : saved ? t("参加承認・メンバー情報の確認待ちです。保存済みでも参加済みとは限りません") : group ? t("この部屋に参加すると投稿できます") : t("信頼できる部屋情報を取得できませんでした")}</Txt>
            {canSign && group && !loadingGroup ? <Button label={saved ? t("参加を再申請") : t("参加を申請")} disabled={busy} onPress={() => void join()} /> : null}
          </View>}
          </>}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}

export default function GroupScreen() {
  const params = useLocalSearchParams<{ id: string; relay: string; name?: string }>();
  const me = useAccount((s) => s.pubkey);
  const ref = useMemo(() => typeof params.id === "string" && typeof params.relay === "string" && params.id && params.relay
    ? { id: params.id, relay: params.relay, name: typeof params.name === "string" ? params.name : undefined } : null, [params.id, params.relay, params.name]);
  const mine = useMyGroups((s) => s.list);
  const [, setApproved] = useState(0);
  if (!ref) return <ScreenFrame><Window title={t("部屋を開けません")} onClose={goBack}><Txt>{t("部屋IDまたはリレーが指定されていません。")}</Txt></Window></ScreenFrame>;
  if (!isKnownGroupRelay(ref.relay, mine)) {
    return (
      <ScreenFrame>
        <Window title={t("知らないリレーの部屋")} onClose={goBack}>
          <View className="gap-[12px] p-[16px]">
            <Txt className="text-[15px] leading-[23px]">
              {t("この部屋は {host} にあります。開くと、このリレーにつなぎ、求められればあなたの公開鍵で認証します（リレーに、あなたの公開鍵と IP アドレスがわかります）。", { host: groupHost(ref.relay) })}
            </Txt>
            <View className="flex-row gap-[8px]">
              <Button label={t("やめる")} onPress={goBack} />
              <Button
                variant="primary"
                label={t("つないで開く")}
                onPress={() => {
                  approveGroupRelay(ref.relay);
                  setApproved((n) => n + 1);
                }}
              />
            </View>
          </View>
        </Window>
      </ScreenFrame>
    );
  }
  // Reset drafts, selected threads and embed consent on account/room changes.
  return <GroupConversation key={`${me ?? "readonly"}:${groupKey(ref)}`} groupRef={ref} me={me} />;
}
