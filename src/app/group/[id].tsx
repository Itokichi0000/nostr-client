// リレーのグループ（NIP-29）の部屋：発言の流れと、入る・出る
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useMemo, useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, TextInput, View } from "react-native";

import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { Avatar } from "@/components/Avatar";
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
import { useAccount, useCanSign } from "@/nostr/account";
import { GROUP_JOIN, GROUP_LEAVE, groupHost, groupKey, joinGroup, leaveGroup, sendGroupMessage, useGroup, useGroupChat, useMyGroups, useWatchMyGroups, type Group } from "@/nostr/groups29";
import { useMutedPubkeys } from "@/nostr/mute";
import { useTheme } from "@/theme/ThemeProvider";

const Message = memo(function Message({ e, mine, showName }: { e: NDKEvent; mine: boolean; showName: boolean }) {
  const profile = useProfileValue(e.pubkey);
  const name = displayName(profile, e.pubkey);
  if (e.kind === GROUP_JOIN || e.kind === GROUP_LEAVE)
    return (
      <Txt tone="sub" className="self-center py-[4px] text-[11.5px]">
        {name} が{e.kind === GROUP_JOIN ? "入りました" : "出ました"}
      </Txt>
    );
  return (
    <View className={`flex-row gap-[8px] ${mine ? "flex-row-reverse" : ""}`} style={{ marginTop: showName ? 8 : 2 }}>
      <View style={{ width: 30 }}>
        {showName && !mine ? (
          <Pressable accessibilityRole="link" accessibilityLabel={`${name} のプロフィール`} onPress={() => router.push(`/user/${e.pubkey}`)}>
            <Avatar pubkey={e.pubkey} size={30} />
          </Pressable>
        ) : null}
      </View>
      <View className={`max-w-[78%] gap-[2px] ${mine ? "items-end" : "items-start"}`}>
        {showName && !mine ? (
          <Txt tone="sub" className="text-[11.5px] font-bold" numberOfLines={1}>
            {name}
          </Txt>
        ) : null}
        <View className={`rounded-[18px] px-[12px] py-[8px] ${mine ? "rounded-br-[6px] bg-accent" : "rounded-bl-[6px] bg-chip"}`}>
          <Txt tone={mine ? "panel" : "fg"} className="text-[14.5px] leading-[21px]" selectable>
            {e.content}
          </Txt>
        </View>
        <Txt tone="sub" className="text-[10.5px]">
          {clockTime(e.created_at ?? 0)}
        </Txt>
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
  const { messages, loading } = useGroupChat(ref);
  const muted = useMutedPubkeys();
  const joined = useMyGroups((s) => !!ref && s.list.some((g) => groupKey(g) === groupKey(ref)));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const name = group?.name ?? ref?.name ?? ref?.id ?? "部屋";
  const info: Group | null = ref ? (group ?? { id: ref.id, relay: ref.relay, name, about: "", isPublic: true, isOpen: true }) : null;
  const isMember = joined || (!!me && (members.includes(me) || admins.includes(me)));

  const rows = useMemo(() => [...messages].filter((m) => !muted.has(m.pubkey)).reverse(), [messages, muted]);

  const send = async () => {
    if (!ref || !text.trim()) return;
    if (!canSign) {
      toast("発言は署名方式でログインすると使えます", "error");
      return;
    }
    setBusy(true);
    try {
      await sendGroupMessage(ref, text, messages);
      setText("");
      // 部屋の発言は、DM と同じく「送った」の音
      feedback.send();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? `送れませんでした（${e.message}）` : "送れませんでした", "error");
    } finally {
      setBusy(false);
    }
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
              return <Message e={item} mine={item.pubkey === me} showName={showName} />;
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
            <View className="flex-row items-end gap-[8px] border-t border-line px-[10px] py-[8px]">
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
                disabled={busy || !text.trim()}
                onPress={() => void send()}
                className="h-[42px] w-[42px] items-center justify-center rounded-full bg-accent"
                style={{ opacity: busy || !text.trim() ? 0.5 : 1 }}
              >
                <Icon name="send" size={18} tone="panel" />
              </Pressable>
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
