// グループチャット（Marmot。MLS で暗号化。読めたひとことは、この端末の中にだけ残る）の会話。
// 写真・動画（暗号化メディア v2）・リアクション・送信の取り消し・消えるメッセージ
import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, ScrollView, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { DmMedia, type MediaSource } from "@/components/dm/DmMedia";
import { Icon } from "@/components/icons/Icon";
import { buildChatModel, type ReactionSummary } from "@/components/marmot/chatModel";
import { GroupAvatar } from "@/components/marmot/GroupAvatar";
import { retentionLabel } from "@/components/marmot/retention";
import { useMarmotChat, type ChatLine } from "@/components/marmot/useMarmotChat";
import { Inline } from "@/components/note/NoteContent";
import { explainReadonly } from "@/components/note/noteMenu";
import { closeSheet, openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { BodyText, Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { useMinuteNow } from "@/lib/clock";
import { parseContent, type InlineSegment } from "@/lib/content";
import { AUTO_DM_MEDIA_BYTES, cachedPlainMedia, loadPlainMedia, seedPlainMedia } from "@/lib/dmMedia";
import { feedback } from "@/lib/feedback";
import { clockTime, displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { pickMedia, preparePlainMedia, type PickedMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import {
  loadMarmotAttachment,
  marmotAttachments,
  MediaNotEnabledError,
  reactMarmot,
  retractMarmot,
  retryMarmotWelcome,
  sendMarmotMedia,
  sendMarmotMessage,
  type MarmotAttachment,
} from "@/nostr/marmot/engine";
import { MAX_MARMOT_MEDIA_BYTES } from "@/nostr/marmot/transfer";
import { useMarmot } from "@/nostr/marmot/state";
import { useMutedPubkeys } from "@/nostr/mute";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

/** 送っている途中・送れなかったひとこと（この画面のあいだだけ持つ） */
type Outgoing = { key: string; text: string; media: PickedMedia[]; replyTo?: string; status: "sending" | "failed"; error?: string; at: number };

const MAX_TEXT = 8000;
/** 一度に送れる写真・動画の数 */
const MAX_STAGED = 6;
/** すぐ押せるリアクション */
const QUICK = ["❤️", "👍", "😂", "😮", "😢", "🙏", "🔥", "🎉"];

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

/** 添付 1 つの読み方（そのひとことが届いたときの鍵で開く。復号したものは端末の中に置く） */
function sourceOf(groupId: string, rumorId: string, a: MarmotAttachment): MediaSource {
  const mime = a.mediaType;
  return {
    mime,
    dim: a.dim,
    cached: () => cachedPlainMedia(a.ciphertextSha256, mime),
    load: (auto) => loadPlainMedia(a.ciphertextSha256, mime, () => loadMarmotAttachment(groupId, rumorId, a, auto ? AUTO_DM_MEDIA_BYTES : MAX_MARMOT_MEDIA_BYTES)),
  };
}

const Reactions = memo(function Reactions({ list, mine, canWrite, onToggle }: { list: ReactionSummary[]; mine: boolean; canWrite: boolean; onToggle: (r: ReactionSummary) => void }) {
  return (
    <View className={`flex-row flex-wrap gap-[4px] ${mine ? "justify-end" : ""}`}>
      {list.map((r) => (
        <Pressable
          key={r.emoji}
          accessibilityRole="button"
          accessibilityLabel={r.mine ? t("{emoji} {n}（押すと取り消す）", { emoji: r.emoji, n: r.count }) : t("{emoji} {n}（押すと同じものを付ける）", { emoji: r.emoji, n: r.count })}
          disabled={!canWrite}
          onPress={() => onToggle(r)}
          hitSlop={4}
          className={`flex-row items-center gap-[3px] rounded-full border px-[8px] py-[2px] ${r.mine ? "border-accent bg-soft" : "border-line bg-chip"}`}
        >
          <Txt className="text-[13px]" maxFontSizeMultiplier={1.2}>
            {r.emoji}
          </Txt>
          {r.count > 1 ? (
            <Txt tone={r.mine ? "accent" : "sub"} className="text-[11.5px] font-bold" maxFontSizeMultiplier={1.2}>
              {r.count}
            </Txt>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
});

const Line = memo(function Line({
  groupId,
  line,
  mine,
  showName,
  parent,
  reactions,
  canWrite,
  onMenu,
  onReply,
  onToggleReaction,
}: {
  groupId: string;
  line: ChatLine;
  mine: boolean;
  showName: boolean;
  parent?: { pubkey: string; text: string } | null;
  reactions?: ReactionSummary[];
  canWrite: boolean;
  onMenu: (line: ChatLine) => void;
  onReply: (line: ChatLine) => void;
  onToggleReaction: (line: ChatLine, r: ReactionSummary) => void;
}) {
  const segments = useMemo(() => inlineOf(line.content, line.tags), [line.content, line.tags]);
  const attachments = useMemo(() => marmotAttachments(line.tags), [line.tags]);
  const sources = useMemo(() => attachments.map((a) => sourceOf(groupId, line.id, a)), [attachments, groupId, line.id]);
  const hasText = line.content.trim().length > 0;
  const toggle = useCallback((r: ReactionSummary) => onToggleReaction(line, r), [line, onToggleReaction]);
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
        {sources.length > 0 ? (
          <View className={`gap-[4px] ${mine ? "items-end" : "items-start"}`}>
            {sources.map((src, i) => (
              <DmMedia key={attachments[i].ciphertextSha256} source={src} onLongPress={() => onMenu(line)} />
            ))}
          </View>
        ) : null}
        {hasText || parent !== undefined ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("{who}、{time}：{text}", { who: mine ? t("あなた") : t("参加者"), time: clockTime(line.created_at), text: line.content })}
            accessibilityHint={t("長押しでリアクション・返信・コピー")}
            onLongPress={() => onMenu(line)}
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
            {hasText ? (
              <BodyText selectable>
                {segments.map((seg, i) => (
                  <Inline key={i} seg={seg} />
                ))}
              </BodyText>
            ) : null}
          </Pressable>
        ) : null}
        {reactions && reactions.length > 0 ? <Reactions list={reactions} mine={mine} canWrite={canWrite} onToggle={toggle} /> : null}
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
          {canWrite ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("リアクションを付ける")} hitSlop={8} onPress={() => onMenu(line)} className="py-[2px]">
              <Icon name="smile" size={13} tone="sub" />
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
      {item.media.length > 0 ? (
        <View className="flex-row flex-wrap justify-end gap-[4px]" style={{ opacity: failed ? 1 : 0.6 }}>
          {item.media.map((m, i) => (
            <View key={i} className="overflow-hidden rounded-[12px] bg-chip" style={{ width: 96, height: 96 }}>
              {m.mime.startsWith("image/") ? <Image source={m.uri} style={{ width: 96, height: 96 }} contentFit="cover" /> : <View className="flex-1 items-center justify-center"><Icon name="play" size={22} tone="sub" /></View>}
            </View>
          ))}
        </View>
      ) : null}
      {item.text ? (
        <View
          className={`max-w-[82%] rounded-[18px] rounded-br-[6px] px-[13px] py-[8px] ${failed ? "border border-hot bg-soft" : "bg-soft"}`}
          style={{ opacity: failed ? 1 : 0.6 }}
        >
          <BodyText>{item.text}</BodyText>
        </View>
      ) : null}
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
          {item.media.length > 0 ? t("暗号化して送っています…") : t("送信中…")}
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
  const now = useMinuteNow();
  const [text, setText] = useState("");
  const [reply, setReply] = useState<ChatLine | null>(null);
  const [staged, setStaged] = useState<PickedMedia[]>([]);
  const [picking, setPicking] = useState(false);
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
  const retention = group?.retention ?? 0;
  const model = useMemo(() => buildChatModel(chat.lines, me, muted, retention, now), [chat.lines, me, muted, retention, now]);
  const { rows, byId, reactions } = model;
  const iAmAdmin = !!group?.admins.includes(me);

  const deliver = useCallback(
    async (item: Outgoing) => {
      try {
        if (item.media.length > 0) {
          const files = [];
          for (const m of item.media) {
            const p = await preparePlainMedia(m);
            files.push({ bytes: p.bytes, mime: p.mime, width: p.width, height: p.height });
          }
          const sent = await sendMarmotMedia(groupId, files, item.text, item.replyTo);
          // 自分の画面には、選んだ写真をそのまま出す（置いたものを取りに行き直さない）
          sent.forEach((s, i) => item.media[i] && seedPlainMedia(s.ciphertextSha256, item.media[i].uri));
        } else {
          await sendMarmotMessage(groupId, item.text, item.replyTo);
        }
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
    if (!body && staged.length === 0) return;
    if (!canSign) return explainReadonly();
    if (!usable || (body && stopIfSecret(body))) return;
    if (staged.length > 0 && !group?.media && !iAmAdmin) {
      toast(new MediaNotEnabledError().message, "error");
      return;
    }
    const item: Outgoing = { key: `${Date.now()}-${Math.random().toString(36).slice(2)}`, text: body, media: staged, replyTo: reply?.id, status: "sending", at: Date.now() };
    setOutgoing((list) => [...list, item]);
    setText("");
    setStaged([]);
    setReply(null);
    void deliver(item);
  };
  const retry = (item: Outgoing) => {
    setOutgoing((list) => list.map((o) => (o.key === item.key ? { ...o, status: "sending", error: undefined } : o)));
    void deliver({ ...item, status: "sending" });
  };

  const attach = async () => {
    if (!canSign) return explainReadonly();
    if (!group?.media && !iAmAdmin) {
      toast(new MediaNotEnabledError().message, "error");
      return;
    }
    setPicking(true);
    try {
      const picked = await pickMedia();
      if (picked.length === 0) return;
      const room = MAX_STAGED - staged.length;
      if (picked.length > room) toast(t("一度に送れるのは {n} 個までです", { n: MAX_STAGED }), "error");
      const ok = picked.slice(0, Math.max(0, room)).filter((m) => !m.size || m.size <= MAX_MARMOT_MEDIA_BYTES);
      if (ok.length < Math.min(picked.length, room)) toast(t("大きすぎて送れません（{max} まで）", { max: "50MB" }), "error");
      setStaged((list) => [...list, ...ok]);
      feedback.tap();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setPicking(false);
    }
  };

  const react = useCallback(
    (line: ChatLine, emoji: string) => {
      if (!canSign) return explainReadonly();
      feedback.pop(true);
      void reactMarmot(groupId, line, emoji).catch((e) => toast(t("リアクションを送れませんでした：{reason}", { reason: e instanceof Error ? e.message : String(e) }), "error"));
    },
    [groupId, canSign],
  );
  const onToggleReaction = useCallback(
    (line: ChatLine, r: ReactionSummary) => {
      if (!canSign) return explainReadonly();
      if (r.mine) {
        feedback.pop(false);
        void retractMarmot(groupId, r.mine, 7).catch((e) => toast(e instanceof Error ? e.message : String(e), "error"));
      } else react(line, r.emoji);
    },
    [groupId, canSign, react],
  );
  const onReply = useCallback((line: ChatLine) => setReply(line), []);
  const onMenu = useCallback(
    (line: ChatLine) => {
      if (!canWrite) {
        if (line.content.trim()) void Clipboard.setStringAsync(line.content).then(() => toast(t("コピーしました"), "ok"));
        return;
      }
      const mine = line.pubkey === me;
      openSheet({
        title: t("ひとこと"),
        header: (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 8 }}>
            {QUICK.map((emoji) => (
              <Pressable
                key={emoji}
                accessibilityRole="button"
                accessibilityLabel={t("{emoji} を付ける", { emoji })}
                onPress={() => closeSheet(() => react(line, emoji))}
                className="h-[44px] w-[44px] items-center justify-center rounded-full bg-chip"
              >
                <Txt className="text-[22px]" maxFontSizeMultiplier={1}>
                  {emoji}
                </Txt>
              </Pressable>
            ))}
          </ScrollView>
        ),
        items: [
          { label: t("返信"), icon: "reply", onPress: () => setReply(line) },
          ...(line.content.trim() ? [{ label: t("コピー"), icon: "copy" as const, onPress: () => void Clipboard.setStringAsync(line.content).then(() => toast(t("コピーしました"), "ok")) }] : []),
          ...(mine
            ? [
                {
                  label: t("送信を取り消す"),
                  icon: "trash" as const,
                  tone: "hot" as const,
                  hint: t("グループのみんなの画面から消えます（もう読んだ人の記憶からは消えません）"),
                  onPress: () => void retractMarmot(groupId, line.id, 9).then(() => toast(t("取り消しました"), "ok")).catch((e) => toast(e instanceof Error ? e.message : String(e), "error")),
                },
              ]
            : []),
        ],
      });
    },
    [canWrite, me, groupId, react],
  );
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
  const status = group ? [t("{n} 人 · 暗号化", { n: group.members.length }), retention > 0 ? t("⏱ {time}で消える", { time: retentionLabel(retention) }) : null].filter(Boolean).join(" · ") : undefined;
  const canSend = (text.trim().length > 0 || staged.length > 0) && !picking;

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window
          title={title}
          status={status}
          onClose={goBack}
          right={
            <Pressable accessibilityRole="button" accessibilityLabel={t("メンバーと設定")} hitSlop={8} onPress={openSettings} className="h-[36px] w-[36px] items-center justify-center">
              <GroupAvatar group={group} size={30} />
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
              const parentId = item.tags.find((tag) => tag[0] === "e" && tag[1])?.[1];
              const parent = parentId ? byId.get(parentId) : undefined;
              return (
                <Line
                  groupId={groupId}
                  line={item}
                  mine={item.pubkey === me}
                  showName={!older || older.pubkey !== item.pubkey || item.created_at - older.created_at > 600}
                  parent={parentId ? (parent && parent.kind === 9 && !muted.has(parent.pubkey) ? { pubkey: parent.pubkey, text: parent.content.slice(0, 120) || t("📷 写真") } : null) : undefined}
                  reactions={reactions.get(item.id)}
                  canWrite={canWrite}
                  onMenu={onMenu}
                  onReply={onReply}
                  onToggleReaction={onToggleReaction}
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
                    {reply.content || t("📷 写真")}
                  </Txt>
                  <Button label={t("解除")} size="sm" onPress={() => setReply(null)} />
                </View>
              ) : null}
              {staged.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 10, paddingTop: 8 }}>
                  {staged.map((m, i) => (
                    <View key={`${m.uri}-${i}`} testID="marmot-staged" className="overflow-hidden rounded-[12px] bg-chip" style={{ width: 72, height: 72 }}>
                      {m.mime.startsWith("image/") ? <Image source={m.uri} style={{ width: 72, height: 72 }} contentFit="cover" /> : <View className="flex-1 items-center justify-center"><Icon name="play" size={20} tone="sub" /></View>}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("この写真を外す")}
                        hitSlop={6}
                        onPress={() => setStaged((list) => list.filter((_, j) => j !== i))}
                        className="absolute right-[3px] top-[3px] h-[22px] w-[22px] items-center justify-center rounded-full bg-fg/70"
                      >
                        <Icon name="close" size={12} tone="panel" />
                      </Pressable>
                    </View>
                  ))}
                </ScrollView>
              ) : null}
              <View className="flex-row items-end gap-[8px] px-[10px] py-[8px]">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("写真・動画を添える")}
                  disabled={picking}
                  onPress={() => void attach()}
                  hitSlop={6}
                  className="h-[44px] w-[36px] items-center justify-center"
                  style={{ opacity: picking ? 0.5 : 1 }}
                >
                  <Icon name="image-plus" size={22} tone="sub" />
                </Pressable>
                <TextInput
                  value={text}
                  onChangeText={setText}
                  multiline
                  maxLength={MAX_TEXT}
                  placeholder={staged.length > 0 ? t("ひとこと添える（なくてもよい）") : t("{name} に書く", { name: title })}
                  placeholderTextColor={colors.sub}
                  accessibilityLabel={t("グループに書く")}
                  underlineColorAndroid="transparent"
                  className="max-h-[120px] min-h-[44px] flex-1 rounded-[21px] bg-chip px-[14px] py-[10px] text-[15px]"
                  style={{ color: colors.fg, outlineStyle: "none" } as object}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("送る")}
                  disabled={!canSend}
                  onPress={send}
                  className="h-[44px] w-[44px] items-center justify-center rounded-full bg-accent"
                  style={{ opacity: canSend ? 1 : 0.5 }}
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
