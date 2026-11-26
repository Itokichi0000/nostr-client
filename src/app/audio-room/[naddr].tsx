// 音声ルームの中：話す人（話しているときに光る）・聞いている人・手を挙げる・マイク・出る・部屋のチャット（kind 1311）。
// 開いただけでは入らない（声のサーバーにはつながない・札ももらわない）。「入って聞く」を押したときに札（NIP-98）をもらってつなぐ。
// マイクは、話す人が自分で入れるまで使わない。ホストは、手を挙げた人を押して話す人にできる
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { nip19 } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { FlashList } from "@shopify/flash-list";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, TextInput, View } from "react-native";

import { NoVoiceNotice, PersonTile, roleLabel } from "@/components/audioRooms/RoomParts";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { ListGuard } from "@/components/ListGuard";
import { explainReadonly, openMuteMenu } from "@/components/note/noteMenu";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { cleanName, clockTime, displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount, useCanSign } from "@/nostr/account";
import { canManage, canSpeak, hasVoice, MAX_ROOM_CHAT, roleOf, type AudioRoom, type RoomRole } from "@/nostr/audioRooms/model";
import { fetchNestsToken } from "@/nostr/audioRooms/nestsAuth";
import { endAudioRoom, sendRoomChat, setRoomSpeaker, useAudioRoom, useRoomPresence } from "@/nostr/audioRooms/rooms";
import { getAudioTransport, type AudioSession } from "@/nostr/audioRooms/transport";
import { useLiveChat } from "@/nostr/liveChat";
import { useMuteFilter } from "@/nostr/mute";
import { useShield } from "@/nostr/shield";
import { personColor } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";

function decodeRoom(naddr: string | string[] | undefined): { pubkey: string; d: string } | null {
  if (typeof naddr !== "string") return null;
  try {
    const d = nip19.decode(naddr);
    if (d.type !== "naddr" || d.data.kind !== 30312) return null;
    return { pubkey: d.data.pubkey, d: d.data.identifier };
  } catch {
    return null;
  }
}

/** チャットの 1 行 */
const ChatLine = memo(function ChatLine({ event, onMenu }: { event: NDKEvent; onMenu: (e: NDKEvent, name: string) => void }) {
  const profile = useProfileValue(event.pubkey);
  const name = displayName(profile, event.pubkey);
  return (
    <Pressable accessibilityLabel={t("{name}：{text}", { name, text: event.content.slice(0, 200) })} onLongPress={() => onMenu(event, name)} delayLongPress={350} className="flex-row gap-[8px] px-[12px] py-[5px]">
      <Avatar pubkey={event.pubkey} size={24} />
      <View className="flex-1" style={{ minWidth: 0 }}>
        <View className="flex-row items-baseline gap-[6px]">
          <Txt className="shrink text-[12.5px] font-bold" style={{ color: personColor(event.pubkey) }} numberOfLines={1}>
            {name}
          </Txt>
          <Txt tone="sub" className="text-[10.5px]">
            {clockTime(event.created_at ?? 0)}
          </Txt>
        </View>
        <Txt className="text-[14px] leading-[20px]">{event.content.slice(0, MAX_ROOM_CHAT)}</Txt>
      </View>
    </Pressable>
  );
});

function HostLine({ room }: { room: AudioRoom }) {
  const profile = useProfileValue(room.pubkey);
  return (
    <Txt tone="sub" className="text-[12.5px]" numberOfLines={1}>
      {t("ホスト：{name}", { name: displayName(profile, room.pubkey) })}
    </Txt>
  );
}

export default function AudioRoomScreen() {
  const { naddr } = useLocalSearchParams<{ naddr: string }>();
  const target = useMemo(() => decodeRoom(naddr), [naddr]);
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const { room, event, presence, loading } = useAudioRoom(target);
  const role: RoomRole = room ? roleOf(room, me) : "listener";
  const transport = getAudioTransport();
  /** 声を出せる版か（iPhone・Android は、いまは聞くだけ） */
  const canPublish = transport?.canPublish !== false;

  const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [hand, setHand] = useState(false);
  const [speaking, setSpeaking] = useState<ReadonlySet<string>>(() => new Set());
  const session = useRef<{ s: AudioSession; publish: boolean; off: (() => void)[] } | null>(null);

  const closeSession = useCallback(() => {
    const cur = session.current;
    session.current = null;
    if (!cur) return;
    for (const off of cur.off) off();
    cur.s.close();
  }, []);
  // 画面を閉じたら出る
  useEffect(() => closeSession, [closeSession]);

  const leave = () => {
    closeSession();
    setJoined(false);
    setMicOn(false);
    setHand(false);
    setSpeaking(new Set());
  };

  // 部屋にいるあいだ、いる（kind 10312）を出す
  useRoomPresence(room?.coord ?? null, joined, { hand, publishing: micOn, muted: !micOn, onstage: canSpeak(role) });

  /** 声のサーバーにつなぐ（publish：話す人として） */
  const connect = async (r: AudioRoom, publish: boolean) => {
    const tp = getAudioTransport();
    if (!tp || !me || !r.streaming) throw new Error(t("この版では声を聞けません"));
    const { token, namespace } = await fetchNestsToken(r, publish);
    const s = await tp.connect({ server: r.streaming, namespace, token, identity: me, publish });
    closeSession();
    const off = [s.onSpeaking((list) => setSpeaking(new Set(list.filter((pk) => /^[0-9a-f]{64}$/.test(pk)).slice(0, 200))))];
    if (s.onClosed)
      off.push(
        s.onClosed(() => {
          if (session.current?.s !== s) return;
          leave();
          toast(t("声のサーバーから切れました"), "error");
        }),
      );
    session.current = { s, publish, off };
  };

  const join = async () => {
    if (!room || busy) return;
    if (!canSign) return explainReadonly();
    if (!transport || !hasVoice(room)) return;
    setBusy(true);
    try {
      await connect(room, canSpeak(role) && canPublish);
      setJoined(true);
      feedback.sent();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const toggleMic = async () => {
    if (!room || busy || !joined) return;
    const next = !micOn;
    setBusy(true);
    try {
      // 聞くだけの札で入っていたら、話す人の札をもらってつなぎ直す
      if (next && !session.current?.publish) await connect(room, true);
      await session.current?.s.setMicOn(next);
      setMicOn(next);
      if (next) setHand(false);
      feedback.tap();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  // 話す人から外されたら、マイクを切る
  useEffect(() => {
    if (!micOn || canSpeak(role)) return;
    void session.current?.s.setMicOn(false).catch(() => {});
    // 役目が変わったことに合わせて画面の状態を戻す（部屋のイベントが届いたとき）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMicOn(false);
  }, [role, micOn]);

  const confirmLeave = () => {
    if (!joined) return goBack();
    leave();
  };

  const end = () => {
    if (!event) return;
    Alert.alert(t("部屋を終えますか？"), t("部屋は「終了」になり、一覧から消えます。入っている人の声も止まります"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("終える"),
        style: "destructive",
        onPress: () =>
          void endAudioRoom(event)
            .then(() => {
              leave();
              toast(t("部屋を終えました"));
            })
            .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error")),
      },
    ]);
  };

  // 人を押したとき：ホストは話す人にする・外す、だれでもプロフィールを見る
  const latest = useRef({ event, role, room });
  useEffect(() => {
    latest.current = { event, role, room };
  });
  const onPerson = useCallback(
    (pubkey: string) => {
      const { event: ev, role: myRole, room: r } = latest.current;
      const theirs = r ? roleOf(r, pubkey) : "listener";
      const manage = !!ev && canManage(myRole) && pubkey !== r?.pubkey && theirs !== "admin";
      openSheet({
        title: roleLabel(theirs),
        items: [
          { label: t("プロフィールを見る"), icon: "user", onPress: () => router.push(`/user/${pubkey}`) },
          ...(manage && theirs === "listener"
            ? [{ label: t("話す人にする"), icon: "mic" as const, onPress: () => void setRoomSpeaker(ev!, pubkey, true).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error")) }]
            : []),
          ...(manage && theirs === "speaker"
            ? [{ label: t("話す人から外す"), icon: "user-x" as const, tone: "hot" as const, onPress: () => void setRoomSpeaker(ev!, pubkey, false).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error")) }]
            : []),
        ],
      });
    },
    [],
  );

  // ─── 話す人・聞いている人 ───
  const { stage, audience } = useMemo(() => {
    if (!room) return { stage: [] as string[], audience: [] as string[] };
    const onStage = new Set<string>([room.pubkey]);
    for (const [pk, r] of room.roles) if (r !== "speaker" || presence.has(pk)) onStage.add(pk);
    if (joined && me && canSpeak(role)) onStage.add(me);
    const aud = [...presence.keys()].filter((pk) => !onStage.has(pk));
    if (joined && me && !onStage.has(me) && !aud.includes(me)) aud.unshift(me);
    return { stage: [...onStage].slice(0, 30), audience: aud.slice(0, 120) };
  }, [room, presence, joined, me, role]);
  const hands = useMemo(() => [...presence.values()].filter((p) => p.hand).length, [presence]);

  // ─── チャット ───
  const chat = useLiveChat(room?.coord ?? null);
  const visible = useMuteFilter();
  const shield = useShield("feed");
  const rows = useMemo(() => chat.messages.filter((e) => visible(e) && (e.pubkey === me || shield(e)?.mode !== "hide")), [chat.messages, visible, shield, me]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    if (!room || sending) return;
    if (!canSign) return explainReadonly();
    const body = text.trim();
    if (!body || stopIfSecret(body)) return;
    setSending(true);
    try {
      const ev = await sendRoomChat(room.coord, body);
      chat.add(ev);
      setText((v) => (v.trim() === body ? "" : v));
      feedback.sent();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setSending(false);
    }
  };
  const onChatMenu = useCallback(
    (e: NDKEvent, name: string) =>
      openSheet({
        title: t("チャット"),
        items: [
          { label: t("プロフィールを見る"), icon: "user", onPress: () => router.push(`/user/${e.pubkey}`) },
          ...(e.pubkey === latest.current.room?.pubkey ? [] : [{ label: t("この人をミュートする"), icon: "mute" as const, tone: "hot" as const, onPress: () => openMuteMenu(e.pubkey, name) }]),
        ],
      }),
    [],
  );

  const title = room ? cleanName(room.title) || t("名前のない部屋") : t("音声ルーム");
  const status = room ? (room.status === "live" ? t("ライブ") : room.status === "planned" ? t("予定") : t("終了")) : undefined;

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window
          title={t("音声ルーム")}
          status={status}
          onClose={confirmLeave}
          right={
            room && role === "host" && room.status !== "ended" ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("部屋を終える")} hitSlop={8} onPress={end}>
                <Icon name="stop" size={20} tone="hot" />
              </Pressable>
            ) : undefined
          }
        >
          {!room || !event ? (
            <EmptyState title={loading ? t("部屋を読み込んでいます…") : t("部屋が見つかりません")} body={loading ? undefined : t("終わって消されたか、つながっているリレーにありません")} />
          ) : (
            <View className="flex-1">
              <ScrollView style={{ flexGrow: 0, flexShrink: 1, maxHeight: "58%" }} contentContainerStyle={{ padding: 14, gap: 12 }} keyboardShouldPersistTaps="handled">
                <View className="gap-[4px]">
                  <Txt className="text-[18px] font-bold" numberOfLines={2}>
                    {title}
                  </Txt>
                  <HostLine room={room} />
                  {room.summary ? (
                    <Txt tone="sub" className="text-[12.5px] leading-[18px]" numberOfLines={3}>
                      {cleanName(room.summary)}
                    </Txt>
                  ) : null}
                </View>
                {!transport ? <NoVoiceNotice naddr={typeof naddr === "string" ? naddr : ""} reason="no-transport" /> : !hasVoice(room) ? <NoVoiceNotice naddr="" reason="no-server" /> : null}
                <Txt tone="sub" className="text-[12px] font-bold">
                  {t("話す人（{n}）", { n: stage.length })}
                </Txt>
                <View className="flex-row flex-wrap gap-[8px]">
                  {stage.map((pk) => {
                    const p = presence.get(pk);
                    const mine = pk === me && joined;
                    return <PersonTile key={pk} pubkey={pk} role={roleOf(room, pk)} speaking={speaking.has(pk)} muted={mine ? !micOn : !!p?.muted} onPress={onPerson} />;
                  })}
                </View>
                <Txt tone="sub" className="text-[12px] font-bold">
                  {hands > 0 ? t("聞いている人（{n}）· 手を挙げている人 {h}", { n: audience.length, h: hands }) : t("聞いている人（{n}）", { n: audience.length })}
                </Txt>
                {audience.length > 0 ? (
                  <View className="flex-row flex-wrap gap-[6px]">
                    {audience.map((pk) => (
                      <PersonTile key={pk} pubkey={pk} role="listener" size={44} hand={pk === me && joined ? hand : presence.get(pk)?.hand} onPress={onPerson} />
                    ))}
                  </View>
                ) : (
                  <Txt tone="sub" className="text-[12px]">
                    {t("まだだれもいません")}
                  </Txt>
                )}
              </ScrollView>

              {/* 入る・手を挙げる・マイク・出る（声を運ぶ部品がない版・声のサーバーが使えない部屋では、上の案内だけ） */}
              {transport && hasVoice(room) ? (
                <View className="flex-row flex-wrap items-center gap-[8px] border-y border-line px-[12px] py-[8px]">
                  {!joined ? (
                    <Button
                      variant="primary"
                      icon="mic"
                      label={busy ? t("つないでいます…") : t("入って聞く")}
                      disabled={busy || room.status === "ended"}
                      onPress={() => void join()}
                      style={{ flex: 1 }}
                    />
                  ) : (
                    <>
                      {canSpeak(role) && !canPublish ? (
                        <Txt tone="sub" className="flex-1 text-[12.5px] leading-[19px]">
                          {t("この版では聞くだけです（話すのは Web 版・Mac アプリか Nests で）")}
                        </Txt>
                      ) : canSpeak(role) ? (
                        <Button variant={micOn ? "primary" : "outline"} icon={micOn ? "mic" : "mute"} label={micOn ? t("マイクを切る") : t("マイクを入れる")} disabled={busy} onPress={() => void toggleMic()} style={{ flex: 1 }} />
                      ) : (
                        <Button variant={hand ? "primary" : "outline"} icon="hand" label={hand ? t("手を下ろす") : t("手を挙げる")} onPress={() => setHand((v) => !v)} style={{ flex: 1 }} />
                      )}
                      <Button icon="corner-left" label={t("出る")} onPress={leave} />
                    </>
                  )}
                </View>
              ) : (
                <View className="border-b border-line" />
              )}

              <View className="flex-1">
                <ListGuard>
                  <FlashList
                    data={rows}
                    keyExtractor={(e) => e.id}
                    maxItemsInRecyclePool={RECYCLE_POOL}
                    renderItem={({ item }) => <ChatLine event={item} onMenu={onChatMenu} />}
                    maintainVisibleContentPosition={{ startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.2, animateAutoScrollToBottom: false }}
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="on-drag"
                    ListEmptyComponent={
                      <Txt tone="sub" className="px-[14px] py-[12px] text-center text-[12.5px]">
                        {chat.loading ? t("チャットを読み込んでいます…") : t("まだチャットはありません。最初のひとことをどうぞ")}
                      </Txt>
                    }
                  />
                </ListGuard>
              </View>
              <View className="flex-row items-end gap-[8px] border-t border-line px-[10px] py-[8px]">
                <TextInput
                  value={text}
                  onChangeText={setText}
                  editable={!sending}
                  multiline
                  maxLength={MAX_ROOM_CHAT}
                  placeholder={canSign ? t("部屋のチャットに書く") : t("書くには署名方式でログインします")}
                  placeholderTextColor={colors.sub}
                  accessibilityLabel={t("部屋のチャットに書く")}
                  underlineColorAndroid="transparent"
                  className="max-h-[90px] min-h-[42px] flex-1 rounded-[21px] bg-chip px-[14px] py-[10px] text-[15px]"
                  style={{ color: colors.fg, outlineStyle: "none" } as object}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("チャットに送る")}
                  disabled={sending}
                  onPress={() => void send()}
                  className="h-[42px] w-[42px] items-center justify-center rounded-full bg-accent"
                  style={{ opacity: sending || !text.trim() ? 0.5 : 1 }}
                >
                  <Icon name="send" size={18} tone="panel" />
                </Pressable>
              </View>
            </View>
          )}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
