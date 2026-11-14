// 公開のチャンネル（NIP-28）の会話。だれでも読めて書ける。発言（kind 42）・返信・いいね・画像。
// ミュートした人・安全の設定でたたむ／出さないもの・自分で隠した発言（kind 43）は出さない
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { AttachmentStrip, useAttachments } from "@/components/compose/Attachments";
import { GroupMessageContent } from "@/components/group/GroupMessageContent";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly, openNoteMenu, runAction } from "@/components/note/noteMenu";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { clockTime, displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { stopIfSecret } from "@/lib/secretGuard";
import { pickMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { reactTo, unreact } from "@/nostr/actions";
import {
  editChannel,
  hideChannelMessage,
  replyOf,
  sendChannelMessage,
  setChannelJoined,
  useChannel,
  useChannelMessages,
  useMyChannels,
  useWatchMyChannels,
  type Channel,
} from "@/nostr/channels28";
import { useDeleted } from "@/nostr/hidden";
import { useMuteFilter } from "@/nostr/mute";
import { useShield } from "@/nostr/shield";
import { ndk } from "@/nostr/ndk";
import { useNoteStats, useStatsStore, watchStats } from "@/nostr/stats";
import { useTheme } from "@/theme/ThemeProvider";
import { isEnglish, t } from "@/i18n";

type Actions = {
  onReply: (e: NDKEvent) => void;
  onLike: (e: NDKEvent) => void;
  onMenu: (e: NDKEvent, name: string) => void;
};

function LikeButton({ event, canWrite, onLike }: { event: NDKEvent; canWrite: boolean; onLike: (e: NDKEvent) => void }) {
  const stats = useNoteStats(event.id);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={stats.likedByMe ? t("いいねを取り消す（{n}）", { n: stats.likes }) : t("いいねする（{n}）", { n: stats.likes })}
      hitSlop={8}
      disabled={!canWrite}
      onPress={() => onLike(event)}
      className="flex-row items-center gap-[3px] py-[6px]"
    >
      <Icon name={stats.likedByMe ? "heart-filled" : "heart"} size={13} tone={stats.likedByMe ? "hot" : "sub"} />
      {stats.likes > 0 ? (
        <Txt tone={stats.likedByMe ? "hot" : "sub"} className="text-[11px]">
          {stats.likes}
        </Txt>
      ) : null}
    </Pressable>
  );
}

const Message = memo(function Message({
  event,
  mine,
  showName,
  parentText,
  fold,
  canWrite,
  actions,
}: {
  event: NDKEvent;
  mine: boolean;
  showName: boolean;
  parentText?: string;
  fold?: string[];
  canWrite: boolean;
  actions: Actions;
}) {
  const profile = useProfileValue(event.pubkey);
  const name = displayName(profile, event.pubkey);
  const [shown, setShown] = useState(false);
  const reasons = fold?.join(isEnglish() ? ", " : "・") ?? ""; // i18n-ignore（区切りの記号）
  if (fold && !shown)
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={t("たたんだ発言（{reasons}）。押すと見る", { reasons })} onPress={() => setShown(true)} className="flex-row items-center gap-[6px] self-start py-[6px]">
        <Icon name="shield" size={13} tone="sub" />
        <Txt tone="sub" className="text-[11.5px]">
          {t("たたんだ発言（{reasons}）· 見る", { reasons })}
        </Txt>
      </Pressable>
    );
  return (
    <View className={`flex-row gap-[8px] ${mine ? "flex-row-reverse" : ""}`} style={{ marginTop: showName ? 8 : 2 }}>
      <View style={{ width: 30 }}>
        {showName && !mine ? (
          <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィール", { name })} onPress={() => router.push(`/user/${event.pubkey}`)}>
            <Avatar pubkey={event.pubkey} size={30} />
          </Pressable>
        ) : null}
      </View>
      <View className={`max-w-[82%] gap-[4px] ${mine ? "items-end" : "items-start"}`}>
        {showName && !mine ? (
          <Txt tone="sub" className="text-[11.5px] font-bold">
            {name}
          </Txt>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("{name} の発言。長押しでメニュー", { name })}
          onLongPress={() => actions.onMenu(event, name)}
          delayLongPress={350}
          className={`gap-[5px] rounded-[18px] px-[12px] py-[8px] ${mine ? "rounded-br-[6px] bg-soft" : "rounded-bl-[6px] bg-chip"}`}
          style={{ minWidth: 0, maxWidth: "100%" }}
        >
          {parentText ? (
            <Txt tone="sub" className="border-l-2 border-accent pl-[6px] text-[11px]" numberOfLines={2}>
              ↪ {parentText}
            </Txt>
          ) : null}
          <GroupMessageContent event={event} />
        </Pressable>
        <View className="flex-row flex-wrap items-center gap-[10px]">
          {canWrite ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("返信する")} hitSlop={8} onPress={() => actions.onReply(event)} className="py-[6px]">
              <Txt tone="sub" className="text-[11px]">
                {t("返信")}
              </Txt>
            </Pressable>
          ) : null}
          <LikeButton event={event} canWrite={canWrite} onLike={actions.onLike} />
          <Pressable accessibilityRole="button" accessibilityLabel={t("発言のメニュー")} hitSlop={8} onPress={() => actions.onMenu(event, name)} className="py-[6px]">
            <Icon name="more" size={14} tone="sub" />
          </Pressable>
          <Txt tone="sub" className="text-[10.5px]">
            {clockTime(event.created_at ?? 0)}
          </Txt>
        </View>
      </View>
    </View>
  );
});

function EditForm({ channel, onDone }: { channel: Channel; onDone: () => void }) {
  const [name, setName] = useState(channel.name);
  const [about, setAbout] = useState(channel.about);
  const [busy, setBusy] = useState(false);
  return (
    <View className="gap-[8px] border-b border-line bg-soft p-[12px]">
      <TextField
        value={name}
        // 字数で切る前に秘密鍵を見る（入力欄の maxLength で切られると、秘密鍵の形でなくなり見つけられない）
        onChangeText={(t) => {
          if (!stopIfSecret(t)) setName([...t].slice(0, 60).join(""));
        }}
        placeholder={t("チャンネルの名前")}
        accessibilityLabel={t("チャンネルの新しい名前")}
      />
      <TextField value={about} onChangeText={setAbout} placeholder={t("どんな話をするところか")} accessibilityLabel={t("チャンネルの新しい説明")} maxLength={400} />
      <View className="flex-row gap-[8px]">
        <Button size="sm" label={t("やめる")} onPress={onDone} disabled={busy} />
        <Button
          size="sm"
          variant="primary"
          icon="check"
          label={busy ? t("保存しています…") : t("保存")}
          disabled={busy}
          onPress={async () => {
            // 名前・説明は公開される。秘密鍵が入っていたら書き換えない
            if (stopIfSecret(name, about)) return;
            setBusy(true);
            try {
              await editChannel(channel, name, about);
              toast(t("チャンネルの名前を変えました"));
              onDone();
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), "error");
            } finally {
              setBusy(false);
            }
          }}
        />
      </View>
    </View>
  );
}

function Conversation({ channel, me }: { channel: Channel; me: string | null }) {
  const { colors } = useTheme();
  const canSign = useCanSign();
  useWatchMyChannels(me);
  const joined = useMyChannels((s) => s.owner === me && s.ids.includes(channel.id));
  const chat = useChannelMessages(channel.id);
  const visible = useMuteFilter();
  const shield = useShield("feed");
  const deleted = useDeleted((s) => s.ids);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<NDKEvent | null>(null);
  const [editing, setEditing] = useState(false);
  const attachments = useAttachments(usePrefs((s) => s.mediaServer));
  const locked = useRef(false);
  const canWrite = canSign && !busy;

  const byId = useMemo(() => new Map(chat.messages.map((e) => [e.id, e])), [chat.messages]);
  const rows = useMemo(
    () =>
      chat.messages
        .filter((e) => !deleted[e.id] && visible(e) && shield(e)?.mode !== "hide")
        .slice()
        .reverse(),
    [chat.messages, deleted, visible, shield],
  );
  // いいねの数を数える（いつもの反応の数と同じしくみ）
  useEffect(() => {
    if (chat.messages.length > 0) watchStats(chat.messages.map((e) => e.id).slice(-120), me);
  }, [chat.messages, me]);

  const send = async () => {
    if (!canSign || locked.current) return;
    if (!text.trim() && attachments.done.length === 0) return;
    if (attachments.uploading > 0) return toast(t("画像を置き終わるまでお待ちください"));
    locked.current = true;
    setBusy(true);
    const submitted = text;
    const sent = [...attachments.items];
    try {
      await sendChannelMessage(channel, submitted, { replyTo: reply, attachments: attachments.done });
      feedback.send();
      setText((v) => (v === submitted ? "" : v));
      setReply(null);
      for (const it of sent) attachments.remove(it.key);
      // はじめて書いたら、入っている一覧にも入れる
      if (!useMyChannels.getState().ids.includes(channel.id)) void setChannelJoined(channel.id, true).catch(() => undefined);
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };

  const latest = useRef({ byId });
  useEffect(() => {
    latest.current = { byId };
  });
  const actions = useMemo<Actions>(
    () => ({
      onReply: (e) => setReply(e),
      onLike: (e) => {
        if (!canSignNow()) return;
        const liked = likedNow(e.id);
        feedback.pop(!liked);
        runAction(() => (liked ? unreact(e, "♥") : reactTo(e, "+")), null);
      },
      onMenu: (e, name) =>
        openSheet({
          title: name,
          items: [
            ...(canSignNow() ? [{ label: t("返信"), icon: "reply" as const, onPress: () => setReply(e) }] : []),
            {
              label: t("本文をコピー"),
              icon: "copy" as const,
              onPress: () => void Clipboard.setStringAsync(e.content).then(() => toast(t("コピーしました"))),
            },
            {
              label: t("この発言を隠す（自分の画面）"),
              icon: "eye-off" as const,
              hint: t("隠したことは公開のイベント（kind 43）で、ほかの端末でも隠れます"),
              onPress: () => runAction(() => hideChannelMessage(e), t("隠しました")),
            },
            { label: t("そのほか（ミュート・通報など）"), icon: "more" as const, onPress: () => openNoteMenu(e, name) },
          ],
        }),
    }),
    [],
  );

  const chooseMedia = async () => {
    try {
      const picked = await pickMedia();
      attachments.add(picked);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const toggleJoin = () => {
    if (!canSign) return toast(t("署名方式でログインすると入れます"), "error");
    feedback.pop(!joined);
    runAction(() => setChannelJoined(channel.id, !joined), joined ? t("チャンネルから出ました") : t("チャンネルに入りました"));
  };
  const leave = () =>
    Alert.alert(t("このチャンネルから出ますか？"), t("入っている一覧から外します。あとでまた入れます"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("出る"), style: "destructive", onPress: toggleJoin },
    ]);

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window
          title={channel.name}
          status={t("公開のチャンネル · だれでも読めて書けます")}
          onClose={goBack}
          right={
            joined ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("チャンネルから出る")} hitSlop={8} onPress={leave}>
                <Icon name="user-x" size={19} tone="sub" />
              </Pressable>
            ) : (
              <Button size="sm" variant="accent" icon="plus" label={t("入る")} accessibilityLabel={t("チャンネルに入る")} onPress={toggleJoin} />
            )
          }
        >
          {channel.about || channel.creator === me ? (
            <View className="flex-row items-center gap-[8px] border-b border-line px-[12px] py-[8px]">
              <Txt tone="sub" className="flex-1 text-[12px] leading-[17px]" numberOfLines={2}>
                {channel.about || t("説明はまだありません")}
              </Txt>
              {channel.creator === me && canSign && !editing ? <Button size="sm" icon="edit" label={t("名前を変える")} onPress={() => setEditing(true)} /> : null}
            </View>
          ) : null}
          {editing ? <EditForm channel={channel} onDone={() => setEditing(false)} /> : null}
          <FlatList
            data={rows}
            inverted
            keyExtractor={(e) => e.id}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 10 }}
            renderItem={({ item, index }) => {
              const older = rows[index + 1];
              const parentId = replyOf(item, channel.id);
              const parent = parentId ? latest.current.byId.get(parentId) : undefined;
              const verdict = shield(item);
              return (
                <Message
                  event={item}
                  mine={item.pubkey === me}
                  showName={!older || older.pubkey !== item.pubkey || (item.created_at ?? 0) - (older.created_at ?? 0) > 600}
                  parentText={parentId ? (parent && visible(parent) ? parent.content.slice(0, 80) || t("画像への返信") : t("返信元は読み込めていません")) : undefined}
                  fold={verdict?.mode === "fold" ? verdict.reasons : undefined}
                  canWrite={canWrite}
                  actions={actions}
                />
              );
            }}
            ListEmptyComponent={
              <View style={{ transform: [{ scaleY: -1 }] }}>
                <EmptyState title={chat.loading ? t("発言を読み込み中…") : t("まだ発言がありません")} body={chat.loading ? undefined : t("最初のひとことをどうぞ")} />
              </View>
            }
          />
          {canSign ? (
            <View className="border-t border-line">
              {reply ? (
                <View className="flex-row items-center gap-[8px] bg-soft px-[12px] py-[7px]">
                  <Txt tone="sub" className="flex-1 text-[12px]" numberOfLines={1}>
                    ↪ {reply.content || t("画像への返信")}
                  </Txt>
                  <Button label={t("やめる")} size="sm" onPress={() => setReply(null)} />
                </View>
              ) : null}
              <AttachmentStrip att={attachments} />
              <View className="flex-row items-end gap-[8px] px-[10px] py-[8px]">
                <Pressable accessibilityRole="button" accessibilityLabel={t("画像・動画を添付")} disabled={busy} onPress={() => void chooseMedia()} className="h-[44px] w-[36px] items-center justify-center">
                  <Icon name="image" size={21} tone="sub" />
                </Pressable>
                <TextInput
                  value={text}
                  onChangeText={setText}
                  editable={!busy}
                  multiline
                  maxLength={12000}
                  placeholder={t("{name} に書く", { name: channel.name })}
                  placeholderTextColor={colors.sub}
                  accessibilityLabel={t("チャンネルに書く")}
                  underlineColorAndroid="transparent"
                  className="max-h-[120px] min-h-[44px] flex-1 rounded-[21px] bg-chip px-[14px] py-[10px] text-[15px]"
                  style={{ color: colors.fg, outlineStyle: "none" } as object}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("発言する")}
                  disabled={busy}
                  onPress={() => void send()}
                  className="h-[44px] w-[44px] items-center justify-center rounded-full bg-accent"
                  style={{ opacity: busy || (!text.trim() && attachments.done.length === 0) ? 0.5 : 1 }}
                >
                  <Icon name="send" size={18} tone="panel" />
                </Pressable>
              </View>
            </View>
          ) : (
            <View className="border-t border-line p-[12px]">
              <Txt tone="sub" className="text-[12px]">
                {t("書くには署名方式でログインしてください")}
              </Txt>
            </View>
          )}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}

/** 行の操作から、いまの状態を読む（行に渡す関数を同じままにするため、フックではなく置き場から読む） */
function canSignNow(): boolean {
  if (ndk.signer) return true;
  explainReadonly();
  return false;
}
const likedNow = (id: string) => !!useStatsStore.getState().byId[id]?.likedByMe;

export default function ChannelScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const channelId = typeof id === "string" && /^[0-9a-f]{64}$/.test(id) ? id : null;
  const channel = useChannel(channelId);
  const me = useAccount((s) => s.pubkey);
  const onBack = useCallback(() => goBack(), []);
  if (!channel)
    return (
      <ScreenFrame>
        <Window title={t("チャンネル")} onClose={onBack}>
          <EmptyState title={channel === undefined ? t("チャンネルを読み込み中…") : t("チャンネルが見つかりません")} body={channel === null ? t("消されたか、つながっているリレーにありません") : undefined} />
        </Window>
      </ScreenFrame>
    );
  return <Conversation key={`${me ?? "readonly"}:${channel.id}`} channel={channel} me={me} />;
}
