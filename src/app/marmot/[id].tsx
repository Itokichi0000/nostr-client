// Marmot のグループの会話（MLS で暗号化。読めたひとことは、この端末の中にだけ残る）
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { useMarmotChat, type ChatLine } from "@/components/marmot/useMarmotChat";
import { Inline } from "@/components/note/NoteContent";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { BodyText, Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { parseContent, type InlineSegment } from "@/lib/content";
import { feedback } from "@/lib/feedback";
import { clockTime, displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount, useCanSign } from "@/nostr/account";
import { retryMarmotWelcome, sendMarmotMessage } from "@/nostr/marmot/engine";
import { useMarmot } from "@/nostr/marmot/state";
import { useMutedPubkeys } from "@/nostr/mute";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

/** 送っている途中・送れなかったひとこと（この画面のあいだだけ持つ） */
type Outgoing = { key: string; text: string; replyTo?: string; status: "sending" | "failed"; error?: string; at: number };

const MAX_TEXT = 8000;

/** 文の中のリンク・メンションなどを分ける。写真・動画・投稿の参照は、勝手に読み込まずリンクとして出す */
function inlineOf(text: string, tags: string[][]): InlineSegment[] {
  return parseContent(text, tags).map((seg): InlineSegment => {
    switch (seg.type) {
      case "image":
      case "video":
        return { type: "link", url: seg.url };
      case "note":
      case "address":
        return { type: "text", text: seg.raw };
      case "invoice":
        return { type: "text", text: seg.pr };
      default:
        return seg;
    }
  });
}

function Name({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return <>{displayName(profile, pubkey)}</>;
}

const Line = memo(function Line({ line, mine, showName, parent, canWrite, onReply }: {
  line: ChatLine; mine: boolean; showName: boolean; parent?: { pubkey: string; text: string } | null; canWrite: boolean; onReply: (line: ChatLine) => void;
}) {
  const segments = useMemo(() => inlineOf(line.content, line.tags), [line.content, line.tags]);
  return (
    <View className={`flex-row gap-[8px] ${mine ? "flex-row-reverse" : ""}`} style={{ marginTop: showName ? 10 : 3 }}>
      <View style={{ width: 30 }}>
        {showName && !mine ? (
          <Pressable accessibilityRole="link" accessibilityLabel={t("プロフィールを開く")} onPress={() => router.push(`/user/${line.pubkey}`)}>
            <Avatar pubkey={line.pubkey} size={30} />
          </Pressable>
        ) : null}
      </View>
      <View className={`max-w-[82%] gap-[3px] ${mine ? "items-end" : "items-start"}`} style={{ minWidth: 0 }}>
        {showName && !mine ? (
          <Txt tone="sub" className="text-[11.5px] font-bold" numberOfLines={1}>
            <Name pubkey={line.pubkey} />
          </Txt>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("{who}、{time}：{text}", { who: mine ? t("あなた") : t("参加者"), time: clockTime(line.created_at), text: line.content })}
          accessibilityHint={canWrite ? t("長押しで返信") : undefined}
          onLongPress={canWrite ? () => onReply(line) : undefined}
          delayLongPress={350}
          className={`gap-[4px] rounded-[18px] px-[13px] py-[8px] ${mine ? "rounded-br-[6px] bg-soft" : "rounded-bl-[6px] bg-chip"}`}
          style={{ maxWidth: "100%" }}
        >
          {parent !== undefined ? (
            <Txt tone="sub" className="border-l-2 border-accent pl-[6px] text-[11.5px]" numberOfLines={2}>
              {parent ? (
                <>
                  <Name pubkey={parent.pubkey} />
                  {t("：")}
                  {parent.text}
                </>
              ) : (
                t("返信先は、この端末にありません")
              )}
            </Txt>
          ) : null}
          <BodyText selectable>
            {segments.map((seg, i) => (
              <Inline key={i} seg={seg} />
            ))}
          </BodyText>
        </Pressable>
        <View className="flex-row items-center gap-[8px]">
          <Txt tone="sub" className="text-[10.5px]">
            {clockTime(line.created_at)}
          </Txt>
          {canWrite ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("返信する")} hitSlop={8} onPress={() => onReply(line)} className="py-[2px]">
              <Txt tone="sub" className="text-[11px]">
                {t("返信")}
              </Txt>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
});

function Pending({ item, onRetry, onDrop }: { item: Outgoing; onRetry: () => void; onDrop: () => void }) {
  const failed = item.status === "failed";
  return (
    <View className="mt-[3px] items-end gap-[3px]">
      <View
        className={`max-w-[82%] rounded-[18px] rounded-br-[6px] px-[13px] py-[8px] ${failed ? "border border-hot bg-soft" : "bg-soft"}`}
        style={{ opacity: failed ? 1 : 0.6 }}
      >
        <BodyText>{item.text}</BodyText>
      </View>
      {failed ? (
        <View className="max-w-[82%] items-end gap-[4px]">
          <Txt tone="hot" className="text-[11.5px]">
            {t("送れませんでした：{reason}", { reason: item.error ?? "" })}
          </Txt>
          <View className="flex-row gap-[8px]">
            <Button size="sm" label={t("消す")} onPress={onDrop} />
            <Button size="sm" variant="primary" label={t("もう一度送る")} onPress={onRetry} />
          </View>
        </View>
      ) : (
        <Txt tone="sub" className="text-[10.5px]">
          {t("送信中…")}
        </Txt>
      )}
    </View>
  );
}

function Conversation({ groupId, me }: { groupId: string; me: string }) {
  const { colors } = useTheme();
  const canSign = useCanSign();
  const group = useMarmot((s) => s.groups[groupId]);
  const phase = useMarmot((s) => s.phase);
  const focused = useIsFocused();
  const chat = useMarmotChat(groupId, focused);
  const muted = useMutedPubkeys();
  const [text, setText] = useState("");
  const [reply, setReply] = useState<ChatLine | null>(null);
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const usable = !!group && group.status === "active" && group.supported;
  const canWrite = usable && canSign;
  const byId = useMemo(() => new Map(chat.lines.map((l) => [l.id, l])), [chat.lines]);
  const rows = useMemo(() => chat.lines.filter((l) => !muted.has(l.pubkey)).slice().reverse(), [chat.lines, muted]);

  const deliver = useCallback(
    async (item: Outgoing) => {
      try {
        await sendMarmotMessage(groupId, item.text, item.replyTo);
        if (!alive.current) return;
        setOutgoing((list) => list.filter((o) => o.key !== item.key));
        feedback.send();
      } catch (e) {
        if (!alive.current) return;
        const error = e instanceof Error ? e.message : String(e);
        setOutgoing((list) => list.map((o) => (o.key === item.key ? { ...o, status: "failed", error } : o)));
        feedback.error();
      }
    },
    [groupId],
  );

  const send = () => {
    const body = text.trim();
    if (!body) return;
    if (!canSign) return explainReadonly();
    if (!usable || stopIfSecret(body)) return;
    const item: Outgoing = { key: `${Date.now()}-${Math.random().toString(36).slice(2)}`, text: body, replyTo: reply?.id, status: "sending", at: Date.now() };
    setOutgoing((list) => [...list, item]);
    setText("");
    setReply(null);
    void deliver(item);
  };
  const retry = (item: Outgoing) => {
    setOutgoing((list) => list.map((o) => (o.key === item.key ? { ...o, status: "sending", error: undefined } : o)));
    void deliver({ ...item, status: "sending" });
  };

  const onReply = useCallback((line: ChatLine) => setReply(line), []);
  const retryWelcome = async (pubkey: string) => {
    try {
      toast((await retryMarmotWelcome(groupId, pubkey)) ? t("招待を送り直しました") : t("まだ届きませんでした"), "ok");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  if (phase === "ready" && !group) {
    return (
      <ScreenFrame>
        <Window title={t("グループがありません")} onClose={goBack}>
          <EmptyState title={t("このグループは、この端末にありません")} body={t("抜けた・消した、またはほかの端末で参加したグループです")} />
        </Window>
      </ScreenFrame>
    );
  }

  const title = group?.name ?? t("読み込み中…");
  const openSettings = () => router.push({ pathname: "/marmot/settings", params: { id: groupId } });
  const banner =
    group?.status === "removed"
      ? t("このグループから外されました。これより後のひとことは読めません")
      : group?.status === "disbanded"
        ? t("このグループは解散しました")
        : group && !group.supported
          ? t("古い形のグループなので、読み書きできません（作り直す必要があります）")
          : null;

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window
          title={title}
          status={group ? t("{n} 人 · MLS で暗号化", { n: group.members.length }) : undefined}
          onClose={goBack}
          right={
            <Pressable accessibilityRole="button" accessibilityLabel={t("メンバーと設定")} hitSlop={8} onPress={openSettings} className="h-[36px] w-[36px] items-center justify-center">
              <Icon name="users" size={20} tone="sub" />
            </Pressable>
          }
        >
          {banner ? (
            <View className="border-b border-line bg-soft px-[14px] py-[10px]">
              <Txt className="text-[12.5px] leading-[19px]">{banner}</Txt>
            </View>
          ) : null}
          {group?.undelivered.map((pubkey) => (
            <View key={pubkey} className="flex-row items-center gap-[8px] border-b border-line bg-chip px-[14px] py-[8px]">
              <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
                <Name pubkey={pubkey} /> {t("に、招待がまだ届いていません")}
              </Txt>
              <Button size="sm" label={t("送り直す")} onPress={() => void retryWelcome(pubkey)} />
            </View>
          ))}
          <FlatList
            data={rows}
            inverted
            keyExtractor={(l) => l.id}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 10 }}
            ListHeaderComponent={
              outgoing.length > 0 ? (
                <View>
                  {outgoing.map((o) => (
                    <Pending key={o.key} item={o} onRetry={() => retry(o)} onDrop={() => setOutgoing((list) => list.filter((x) => x.key !== o.key))} />
                  ))}
                </View>
              ) : null
            }
            renderItem={({ item, index }) => {
              const older = rows[index + 1];
              const parentId = item.tags.find((t) => t[0] === "e" && t[1])?.[1];
              const parent = parentId ? byId.get(parentId) : undefined;
              return (
                <Line
                  line={item}
                  mine={item.pubkey === me}
                  showName={!older || older.pubkey !== item.pubkey || item.created_at - older.created_at > 600}
                  parent={parentId ? (parent && !muted.has(parent.pubkey) ? { pubkey: parent.pubkey, text: parent.content.slice(0, 120) } : null) : undefined}
                  canWrite={canWrite}
                  onReply={onReply}
                />
              );
            }}
            ListEmptyComponent={
              outgoing.length > 0 ? null : (
                <View style={{ transform: [{ scaleY: -1 }] }}>
                  <EmptyState
                    title={chat.loading ? t("読み込んでいます…") : chat.error ? t("読み込めませんでした") : t("まだひとこともありません")}
                    body={chat.loading ? undefined : (chat.error ?? t("参加する前のひとことは読めません。最初のひとことをどうぞ"))}
                  />
                </View>
              )
            }
          />
          {usable ? (
            <View className="border-t border-line">
              {reply ? (
                <View className="flex-row items-center gap-[8px] bg-soft px-[12px] py-[7px]">
                  <Txt tone="sub" className="flex-1 text-[12px]" numberOfLines={1}>
                    ↪ <Name pubkey={reply.pubkey} />
                    {t("：")}
                    {reply.content}
                  </Txt>
                  <Button label={t("解除")} size="sm" onPress={() => setReply(null)} />
                </View>
              ) : null}
              <View className="flex-row items-end gap-[8px] px-[10px] py-[8px]">
                <TextInput
                  value={text}
                  onChangeText={setText}
                  multiline
                  maxLength={MAX_TEXT}
                  placeholder={t("{name} に書く", { name: title })}
                  placeholderTextColor={colors.sub}
                  accessibilityLabel={t("グループに書く")}
                  underlineColorAndroid="transparent"
                  className="max-h-[120px] min-h-[44px] flex-1 rounded-[21px] bg-chip px-[14px] py-[10px] text-[15px]"
                  style={{ color: colors.fg, outlineStyle: "none" } as object}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("送る")}
                  disabled={!text.trim()}
                  onPress={send}
                  className="h-[44px] w-[44px] items-center justify-center rounded-full bg-accent"
                  style={{ opacity: text.trim() ? 1 : 0.5 }}
                >
                  <Icon name="send" size={18} tone="panel" />
                </Pressable>
              </View>
            </View>
          ) : null}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}

export default function MarmotGroupScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const me = useAccount((s) => s.pubkey);
  const id = typeof params.id === "string" && /^[0-9a-f]{16,128}$/.test(params.id) ? params.id : null;
  if (!id || !me) {
    return (
      <ScreenFrame>
        <Window title={t("グループを開けません")} onClose={goBack}>
          <EmptyState title={t("グループを開けません")} body={me ? t("グループの番号が正しくありません") : t("ログインすると使えます")} />
        </Window>
      </ScreenFrame>
    );
  }
  // アカウント・グループを替えたら、打ちかけの文と送る途中のものを持ち越さない
  return <Conversation key={`${me}:${id}`} groupId={id} me={me} />;
}
