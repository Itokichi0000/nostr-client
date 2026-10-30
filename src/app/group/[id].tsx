// リレーのグループ（NIP-29）の部屋：発言の流れと、入る・出る
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useMemo, useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, TextInput, View } from "react-native";

import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { Avatar } from "@/components/Avatar";
import { AttachmentStrip, useAttachments } from "@/components/compose/Attachments";
import { NoteContent } from "@/components/note/NoteContent";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { clockTime, displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { GROUP_JOIN, GROUP_LEAVE, groupHost, groupKey, joinGroup, leaveGroup, sendGroupMessage, sendGroupReaction, useGroup, useGroupChat, useMyGroups, useWatchMyGroups, type Group } from "@/nostr/groups29";
import { useMutedPubkeys } from "@/nostr/mute";
import { useTheme } from "@/theme/ThemeProvider";

const Message = memo(function Message({
  e, mine, showName, reactions, replyPreview, onReply, onReact, canReact, onTimecode,
}: {
  e: NDKEvent;
  mine: boolean;
  showName: boolean;
  reactions: NDKEvent[];
  replyPreview?: string;
  onReply: () => void;
  onReact: () => void;
  canReact: boolean;
  onTimecode: (time: number, url: string) => void;
}) {
  const profile = useProfileValue(e.pubkey);
  const name = displayName(profile, e.pubkey);
  if (e.kind === GROUP_JOIN || e.kind === GROUP_LEAVE)
    return <Txt tone="sub" className="self-center py-[4px] text-[11.5px]">{name} が{e.kind === GROUP_JOIN ? "入りました" : "出ました"}</Txt>;

  const tally = new Map<string, number>();
  for (const r of reactions) {
    const emoji = r.content === "+" ? "♥" : r.content === "-" ? "👎" : r.content;
    if (emoji && emoji.length <= 12) tally.set(emoji, (tally.get(emoji) ?? 0) + 1);
  }
  return (
    <View className={`flex-row gap-[8px] ${mine ? "flex-row-reverse" : ""}`} style={{ marginTop: showName ? 8 : 2 }}>
      <View style={{ width: 30 }}>
        {showName && !mine ? (
          <Pressable accessibilityRole="link" accessibilityLabel={`${name} のプロフィール`} onPress={() => router.push(`/user/${e.pubkey}`)}>
            <Avatar pubkey={e.pubkey} size={30} />
          </Pressable>
        ) : null}
      </View>
      <View className={`max-w-[78%] gap-[4px] ${mine ? "items-end" : "items-start"}`}>
        {showName && !mine ? <Txt tone="sub" className="text-[11.5px] font-bold" numberOfLines={1}>{name}</Txt> : null}
        <View className={`gap-[5px] rounded-[18px] px-[12px] py-[8px] ${mine ? "rounded-br-[6px] bg-soft" : "rounded-bl-[6px] bg-chip"}`}>
          {replyPreview ? <Txt tone="sub" className="border-l-2 border-accent pl-[6px] text-[11px]" numberOfLines={2}>↪ {e.tagValue("video-t") ? `@ ${Math.floor(Number(e.tagValue("video-t")) / 60)}:${String(Number(e.tagValue("video-t")) % 60).padStart(2, "0")} · ` : ""}{replyPreview}</Txt> : null}
          <NoteContent event={e} size="sm" onVideoTimecode={canReact ? onTimecode : undefined} />
        </View>
        <View className="flex-row flex-wrap items-center gap-[8px]">
          {canReact ? (
            <Pressable accessibilityRole="button" accessibilityLabel="返信する" onPress={onReply} className="flex-row items-center gap-[2px]">
              <Icon name="reply" size={13} tone="sub" />
              <Txt tone="sub" className="text-[10.5px]">返信</Txt>
            </Pressable>
          ) : null}
          {canReact ? (
            <Pressable accessibilityRole="button" accessibilityLabel="いいねする" onPress={onReact} className="flex-row items-center gap-[2px]">
              <Icon name="heart" size={13} tone="sub" />
              <Txt tone="sub" className="text-[10.5px]">いいね</Txt>
            </Pressable>
          ) : null}
          {[...tally].map(([emoji, count]) => (
            <View key={emoji} className="rounded-full bg-chip px-[7px] py-[2px]">
              <Txt className="text-[11px]">{emoji} {count}</Txt>
            </View>
          ))}
          <Txt tone="sub" className="text-[10.5px]">{clockTime(e.created_at ?? 0)}</Txt>
        </View>
      </View>
    </View>
  );
});

export default function GroupScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ id: string; relay: string; name?: string }>();
  const ref = useMemo(() => (params.id && params.relay ? { id: params.id, relay: params.relay, name: params.name || undefined } : null), [params.id, params.relay, params.name]);
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  useWatchMyGroups(me);
  const { group, members, admins } = useGroup(ref);
  const { messages, reactions, loading } = useGroupChat(ref);
  const muted = useMutedPubkeys();
  const joined = useMyGroups((s) => !!ref && s.list.some((g) => groupKey(g) === groupKey(ref)));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [replyTarget, setReplyTarget] = useState<NDKEvent | null>(null);
  const [videoAnchor, setVideoAnchor] = useState<{ time: number; url: string } | null>(null);
  const attachments = useAttachments(usePrefs((s) => s.mediaServer));
  const name = group?.name ?? ref?.name ?? ref?.id ?? "部屋";
  const info: Group | null = ref ? (group ?? { id: ref.id, relay: ref.relay, name, about: "", isPublic: true, isOpen: true }) : null;
  const isMember = joined || (!!me && (members.includes(me) || admins.includes(me)));

  const rows = useMemo(() => [...messages].filter((m) => !muted.has(m.pubkey)).reverse(), [messages, muted]);
  const messageById = useMemo(() => new Map(messages.map((e) => [e.id, e])), [messages]);
  const reactionsByTarget = useMemo(() => {
    const map = new Map<string, NDKEvent[]>();
    for (const r of reactions) {
      const id = r.tagValue("e");
      if (!id) continue;
      map.set(id, [...(map.get(id) ?? []), r]);
    }
    return map;
  }, [reactions]);
  const cannotSend = busy || attachments.uploading > 0 || attachments.failed > 0 || (!text.trim() && attachments.done.length === 0);

  const send = async () => {
    if (!ref || cannotSend) return;
    if (!canSign) {
      toast("発言は署名方式でログインすると使えます", "error");
      return;
    }
    setBusy(true);
    try {
      await sendGroupMessage(ref, text, messages, { replyTo: replyTarget, attachments: attachments.done, videoTime: videoAnchor?.time, videoUrl: videoAnchor?.url });
      setText("");
      setReplyTarget(null);
      setVideoAnchor(null);
      for (const item of attachments.items) attachments.remove(item.key);
      feedback.send();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? `送れませんでした（${e.message}）` : "送れませんでした", "error");
    } finally {
      setBusy(false);
    }
  };

  const like = async (target: NDKEvent) => {
    if (!ref || !canSign || !isMember) return;
    if ((reactionsByTarget.get(target.id) ?? []).some((r) => r.pubkey === me && r.content === "+")) {
      toast("すでにいいねしています");
      return;
    }
    try {
      await sendGroupReaction(ref, target, messages);
      feedback.tap();
    } catch (e) {
      toast(e instanceof Error ? e.message : "リアクションを送れませんでした", "error");
    }
  };

  const chooseMedia = () => {
    const pick = async () => {
      try {
        attachments.add(await pickMedia());
      } catch (e) {
        toast(e instanceof Error ? e.message : "画像・動画を選べませんでした", "error");
      }
    };
    if (group?.isPublic === false) {
      Alert.alert(
        "非公開の部屋でもファイルは公開されます",
        "選んだ写真や動画は暗号化されずBlossomサーバーにアップロードされます。アクセス制限が必要なファイルは添付しないでください。",
        [
          { text: "やめる", style: "cancel" },
          { text: "内容を確認して選ぶ", onPress: () => void pick() },
        ],
      );
      return;
    }
    void pick();
  };

  const join = async () => {
    if (!info) return;
    if (!canSign) {
      toast("署名方式でログインすると入れます", "error");
      return;
    }
    setBusy(true);
    try {
      await joinGroup(info);
      toast(info.isOpen ? `「${name}」に入りました` : `「${name}」に入りたいと伝えました（管理者の許可を待ちます）`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const leave = () =>
    ref &&
    Alert.alert(`「${name}」から出ますか？`, undefined, [
      { text: "やめる", style: "cancel" },
      {
        text: "出る",
        style: "destructive",
        onPress: async () => {
          try {
            await leaveGroup(ref);
            toast("部屋から出ました");
          } catch (e) {
            toast(e instanceof Error ? e.message : String(e), "error");
          }
        },
      },
    ]);

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window
          title={name}
          status={`${groupHost(ref?.relay ?? "")}${members.length ? ` · ${members.length} 人` : ""}`}
          onClose={goBack}
          right={
            joined ? (
              <Pressable accessibilityRole="button" accessibilityLabel="部屋から出る" hitSlop={8} onPress={leave} className="p-[4px]">
                <Icon name="user-x" size={19} tone="sub" />
              </Pressable>
            ) : undefined
          }
        >
          <FlatList
            data={rows}
            inverted
            keyExtractor={(e) => e.id}
            // 打っているあいだも、発言・リンクを 1 回で押せるように。下へはらうとキーボードをしまう
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 10 }}
            renderItem={({ item, index }) => {
              const older = rows[index + 1];
              const showName = !older || older.pubkey !== item.pubkey || (item.created_at ?? 0) - (older.created_at ?? 0) > 600 || older.kind !== item.kind;
              const parentId = item.tags.find((t) => t[0] === "e" && t[3] === "reply")?.[1];
              return <Message e={item} mine={item.pubkey === me} showName={showName} reactions={reactionsByTarget.get(item.id) ?? []} replyPreview={parentId ? (messageById.get(parentId)?.content || "元のメッセージ") : undefined} onReply={() => { setReplyTarget(item); setVideoAnchor(null); }} onReact={() => void like(item)} onTimecode={(time, url) => { setReplyTarget(item); setVideoAnchor({ time, url }); }} canReact={isMember && canSign && item.kind === 9} />;
            }}
            ListEmptyComponent={
              loading ? null : (
                <View style={{ transform: [{ scaleY: -1 }] }}>
                  <EmptyState title="まだ発言がありません" body={group?.about || "最初のひとことをどうぞ"} />
                </View>
              )
            }
          />
          {isMember ? (
            <View className="border-t border-line">
              {replyTarget ? (
                <View className="flex-row items-center gap-[8px] bg-soft px-[12px] py-[7px]">
                  <Txt tone="sub" className="flex-1 text-[12px]" numberOfLines={1}>↪ {videoAnchor ? `@${Math.floor(videoAnchor.time / 60)}:${String(Math.floor(videoAnchor.time % 60)).padStart(2, "0")} · ` : ""}{replyTarget.content || "添付への返信"}</Txt>
                  <Pressable accessibilityRole="button" accessibilityLabel="返信をやめる" onPress={() => { setReplyTarget(null); setVideoAnchor(null); }}>
                    <Icon name="close" size={18} tone="sub" />
                  </Pressable>
                </View>
              ) : null}
              <AttachmentStrip att={attachments} />
              {attachments.items.length > 0 ? (
                <Txt tone="sub" className="px-[12px] py-[4px] text-[10.5px]">画像・動画は公開Blossomサーバーに保存されます。非公開グループでもファイル自体は暗号化されません。</Txt>
              ) : null}
              <View className="flex-row items-end gap-[8px] px-[10px] py-[8px]">
                <Pressable accessibilityRole="button" accessibilityLabel="画像・動画を添付する" disabled={busy} onPress={() => void chooseMedia()} className="h-[42px] w-[36px] items-center justify-center">
                  <Icon name="image" size={21} tone="sub" />
                </Pressable>
                <TextInput
                  underlineColorAndroid="transparent"
                  value={text}
                  onChangeText={setText}
                  placeholder={`${name} に書く`}
                  placeholderTextColor={colors.sub}
                  accessibilityLabel="部屋に書く"
                  multiline
                  className="max-h-[120px] min-h-[42px] flex-1 rounded-[21px] bg-chip px-[14px] py-[10px] text-[15px]"
                  style={{ color: colors.fg, outlineStyle: "none" } as object}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="発言する"
                  disabled={cannotSend}
                  onPress={() => void send()}
                  className="h-[42px] w-[42px] items-center justify-center rounded-full bg-accent"
                  style={{ opacity: cannotSend ? 0.5 : 1 }}
                >
                  <Icon name="send" size={18} tone="panel" />
                </Pressable>
              </View>
            </View>
          ) : (
            <View className="gap-[6px] border-t border-line p-[12px]">
              {group?.about ? (
                <Txt tone="sub" className="text-[12.5px]" numberOfLines={3}>
                  {group.about}
                </Txt>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={info?.isOpen === false ? "入りたいと伝える" : "この部屋に入る"}
                disabled={busy}
                onPress={() => void join()}
                className="h-[44px] flex-row items-center justify-center gap-[6px] rounded-full bg-accent"
              >
                <Icon name="user-plus" size={17} tone="panel" />
                <Txt tone="panel" className="text-[14.5px] font-bold">
                  {info?.isOpen === false ? "入りたいと伝える" : "この部屋に入る"}
                </Txt>
              </Pressable>
            </View>
          )}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
