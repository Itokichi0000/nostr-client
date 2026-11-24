// 広場の会話のパネル：近づいた相手の投稿と、その投稿への返信（会話）、返信を書く欄。
// スマホは下からのシート（上半分に広場が見えたまま）、広い画面は右の列。
// 返信は publishNote でそのまま Nostr に上げる（kind 1 には NIP-10 の返信、それ以外には NIP-22 のコメント）ので、ほかのクライアントでもスレッドとして読める
import { getEventReplyId, NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon, type IconName } from "@/components/icons/Icon";
import { NoteContent } from "@/components/note/NoteContent";
import { NoteActions, Reactions } from "@/components/note/NoteRow";
import { explainReadonly } from "@/components/note/noteMenu";
import { Txt } from "@/components/Txt";
import { keyboardAvoidBehavior, useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { displayName, relativeTime, snippet } from "@/lib/format";
import { publishNote } from "@/nostr/actions";
import { useAccount, useCanSign } from "@/nostr/account";
import { remember } from "@/nostr/eventCache";
import { useDeleted } from "@/nostr/hidden";
import { useMuteFilter } from "@/nostr/mute";
import { watchStats } from "@/nostr/stats";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { useTheme } from "@/theme/ThemeProvider";
import type { SelfSay } from "./Resident";
import { t } from "@/i18n";

type Outgoing = { id: string; text: string; status: "sending" | "sent" | "failed"; error?: string; event?: NDKEvent; at: number };

type Props = {
  /** 話しかけている相手。null なら自分がひとりで話す（広場に投稿する） */
  pubkey: string | null;
  posts: NDKEvent[];
  wide: boolean;
  onClose: () => void;
  /** 自分の吹き出しに出す（送っている・送れた・送れなかった） */
  onSay: (say: SelfSay) => void;
  /** この会話に返信している人（広場にいれば、話の輪に集まる） */
  onParticipants?: (pubkeys: string[]) => void;
};

function SheetButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      className="h-[34px] flex-row items-center gap-[5px] rounded-full bg-chip px-[11px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Icon name={icon} size={15} tone="fg" weight={2.2} />
      <Txt className="text-[12.5px] font-bold">{label}</Txt>
    </Pressable>
  );
}

/** 会話の 1 行（返信）。送っている途中・送れなかったものは、その印と、送り直すボタン */
function ReplyLine({
  pubkey,
  event,
  text,
  status,
  error,
  parentName,
  onRetry,
}: {
  pubkey: string;
  event?: NDKEvent;
  text?: string;
  status?: Outgoing["status"];
  error?: string;
  parentName?: string;
  onRetry?: () => void;
}) {
  const profile = useProfileValue(pubkey);
  const now = useNow();
  return (
    <View className="flex-row gap-[9px] py-[8px]">
      <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィール", { name: displayName(profile, pubkey) })} onPress={() => router.push(`/user/${pubkey}`)}>
        <Avatar pubkey={pubkey} size={30} />
      </Pressable>
      <View className="flex-1 gap-[2px]" style={{ minWidth: 0 }}>
        <View className="flex-row items-center gap-[6px]">
          <Txt className="shrink text-[13px] font-bold" numberOfLines={1}>
            {displayName(profile, pubkey)}
          </Txt>
          {parentName ? (
            <Txt tone="sub" className="shrink text-[11px]" numberOfLines={1}>
              ↩ {parentName}
            </Txt>
          ) : null}
          <Txt tone="sub" className="ml-auto text-[11px]">
            {status === "sending" ? t("送っています…") : event ? relativeTime(event.created_at, now) : ""}
          </Txt>
        </View>
        {event ? <NoteContent event={event} collapse size="sm" /> : <Txt className="text-[14px] leading-[20px]">{text}</Txt>}
        {status === "failed" ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("送り直す")} onPress={onRetry} className="mt-[2px] flex-row items-center gap-[5px]">
            <Icon name="repost" size={13} tone="hot" />
            <Txt tone="hot" className="text-[12px] font-bold">
              {error ? t("送れませんでした（{error}）。押して送り直す", { error }) : t("送れませんでした。押して送り直す")}
            </Txt>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const NO_POSTS: NDKEvent[] = [];
/** 押したときの時刻（描くときではなく、送るときに読む） */
const clockMs = () => Date.now();

export function TalkPanel({ pubkey, posts, wide, onClose, onSay, onParticipants }: Props) {
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const visible = useMuteFilter();
  const profile = useProfileValue(pubkey ?? undefined);
  const name = pubkey ? displayName(profile, pubkey) : "";
  const [index, setIndex] = useState(0);
  const list = pubkey ? posts : NO_POSTS;
  const post = list[Math.min(index, list.length - 1)] as NDKEvent | undefined;
  const [text, setText] = useState("");
  const [outbox, setOutbox] = useState<Outgoing[]>([]);
  const inputRef = useRef<TextInput>(null);
  // KeyboardAvoidingView は自分の位置を親の中で測り、キーボードの位置は画面全体で比べる。広場はホームの見出し・
  // けむりの列・フィードのタブの下にあるので、その分（画面の上からの位置）を渡さないと、返信の欄がキーボードに隠れたままだった
  const frameRef = useRef<View>(null);
  const [windowTop, setWindowTop] = useState(0);
  const keyboard = useKeyboardInset();

  // 相手が替わったら、作り直す（Plaza が key に相手の公開鍵を入れる）
  useEffect(() => {
    if (!post) return;
    remember(post);
    watchStats([post.id], me);
  }, [post, me]);

  // この投稿への返信（会話）。全部をまとめて取って、古い順に並べる
  const filter = useMemo(() => (post ? { kinds: [NDKKind.Text, NDKKind.GenericReply], "#e": [post.id] } : null), [post]);
  const replies = useNoteFeed(filter, `plaza-talk:${post?.id ?? "none"}`, undefined, { paged: false, limit: 200 });
  // 人の名前の下に出すので、署名を確かめた返信だけ（隠した投稿も出さない）
  const verifiedReplies = useVerifiedOnly(replies.events);
  const deleted = useDeleted((s) => s.ids);
  const thread = useMemo(() => {
    const byId = new Map<string, NDKEvent>();
    for (const e of verifiedReplies) if (visible(e) && !deleted[e.id]) byId.set(e.id, e);
    for (const o of outbox) if (o.event) byId.set(o.event.id, o.event);
    return [...byId.values()].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)).slice(-60);
  }, [verifiedReplies, outbox, visible, deleted]);
  const nameOf = useMemo(() => {
    const authors = new Map<string, string>();
    if (post) authors.set(post.id, post.pubkey);
    for (const e of thread) authors.set(e.id, e.pubkey);
    return (id: string | undefined) => (id ? authors.get(id) : undefined);
  }, [post, thread]);

  const participants = useMemo(() => [...new Set(thread.map((e) => e.pubkey))].filter((p) => p !== me && p !== pubkey), [thread, me, pubkey]);
  const participantsKey = participants.join(",");
  useEffect(() => {
    onParticipants?.(participantsKey ? participantsKey.split(",") : []);
  }, [participantsKey, onParticipants]);

  const send = async (raw: string, retryId?: string) => {
    if (!canSign) return explainReadonly();
    const body = raw.trim();
    if (!body) return;
    const at = clockMs();
    const id = retryId ?? `local-${at}`;
    setOutbox((o) => [...o.filter((x) => x.id !== id), { id, text: body, status: "sending", at }]);
    onSay({ text: body, status: "sending", at });
    if (!retryId) setText("");
    try {
      // 1 つ目のリレーが受け取ったら返る（残りは裏で送る）
      const event = await publishNote(body, post ?? undefined);
      setOutbox((o) => o.map((x) => (x.id === id ? { ...x, status: "sent", event } : x)));
      onSay({ text: body, status: "sent", at });
      feedback.sent();
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      setOutbox((o) => o.map((x) => (x.id === id ? { ...x, status: "failed", error } : x)));
      onSay({ text: body, status: "failed", at });
      feedback.error();
    }
  };

  const pending = outbox.filter((o) => !o.event);
  const placeholder = !pubkey ? t("広場でひとこと（Nostr に投稿されます）") : t("{name} に話しかける", { name });

  const sheet = (
    <View
      accessibilityLabel={pubkey ? t("{name} との会話", { name }) : t("広場で話す")}
      style={{
        backgroundColor: colors.panel,
        borderColor: colors.line,
        ...(wide
          ? { flex: 1, borderLeftWidth: 1 }
          : { borderTopLeftRadius: 22, borderTopRightRadius: 22, borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1, maxHeight: "100%" }),
      }}
    >
      {wide ? null : <View style={{ alignSelf: "center", width: 38, height: 4, borderRadius: 2, backgroundColor: colors.line, marginTop: 8 }} />}
      {/* 見出し：相手の名前と、プロフィール・スレッド・閉じる */}
      <View className="flex-row items-center gap-[8px] px-[14px] pb-[8px] pt-[10px]">
        {pubkey ? <Avatar pubkey={pubkey} size={34} /> : <Icon name="flame" size={26} tone="accent" />}
        <View className="flex-1" style={{ minWidth: 0 }}>
          <Txt round className="text-[15px]" numberOfLines={1}>
            {pubkey ? name : t("広場で話す")}
          </Txt>
          <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
            {pubkey ? t("公開の返信になります（ほかの人にも見えます）") : t("書いたことは、自分の吹き出しになります")}
          </Txt>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("会話を閉じる")} onPress={onClose} hitSlop={8} className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip">
          <Icon name="close" size={16} tone="fg" weight={2.4} />
        </Pressable>
      </View>
      {pubkey ? (
        <View className="flex-row flex-wrap gap-[6px] px-[14px] pb-[8px]">
          <SheetButton icon="user" label={t("プロフィール")} onPress={() => router.push(`/user/${pubkey}`)} />
          {post ? <SheetButton icon="list" label={t("スレッドで見る")} onPress={() => router.push(`/thread/${post.id}`)} /> : null}
        </View>
      ) : null}
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
        {pubkey && list.length > 1 ? (
          // その人の最近の投稿から選ぶ（吹き出しはいちばん新しいもの）
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            scrollsToTop={false}
            style={{ flexGrow: 0, flexShrink: 0 }}
            contentContainerStyle={{ gap: 6, paddingBottom: 8 }}
          >
            {list.map((p, i) => (
              <Pressable
                key={p.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: i === index }}
                accessibilityLabel={t("{which}：{text}", { which: i === 0 ? t("最新の投稿") : t("{n} つ前の投稿", { n: i }), text: snippet(p.content, 20) })}
                onPress={() => setIndex(i)}
                className={`min-h-[28px] justify-center rounded-full px-[10px] ${i === index ? "bg-accent" : "bg-chip"}`}
              >
                <Txt className="text-[11.5px] font-bold" numberOfLines={1} style={{ color: i === index ? colors.panel : colors.fg, maxWidth: 130 }}>
                  {i === 0 ? t("最新") : snippet(p.content, 10) || t("{n} つ前", { n: i })}
                </Txt>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        {post ? (
          <View className="gap-[6px] rounded-[16px] p-[12px]" style={{ backgroundColor: colors.chip }}>
            <NoteContent key={post.id} event={post} collapse selectable />
            <Reactions event={post} />
            <NoteActions event={post} name={name} />
          </View>
        ) : pubkey ? (
          <Txt tone="sub" className="text-[13px]">
            {t("この人の投稿がまだ手元にありません")}
          </Txt>
        ) : null}
        {post ? (
          <View className="mt-[10px]">
            <View className="flex-row items-center gap-[6px] pb-[2px]">
              <Icon name="users" size={14} tone="sub" />
              <Txt tone="sub" className="text-[12px] font-bold">
                {thread.length > 0 ? t("会話 {n}", { n: thread.length }) : replies.eose ? t("まだだれも返信していません。最初に話しかけてみましょう") : t("会話を読み込んでいます…")}
              </Txt>
            </View>
            {thread.map((e) => {
              const parent = getEventReplyId(e);
              const parentAuthor = parent && parent !== post.id ? nameOf(parent) : undefined;
              const mine = outbox.find((o) => o.event?.id === e.id);
              return <ReplyLine key={e.id} pubkey={e.pubkey} event={e} status={mine?.status} parentName={parentAuthor ? displayName(undefined, parentAuthor) : undefined} />;
            })}
          </View>
        ) : null}
        {me
          ? pending.map((o) => <ReplyLine key={o.id} pubkey={me} text={o.text} status={o.status} error={o.error} onRetry={() => send(o.text, o.id)} />)
          : null}
        {!pubkey && outbox.some((o) => o.event) ? (
          <Txt tone="sub" className="pb-[6px] text-[12px]">
            {t("広場に投稿しました。フォローしている人のタイムラインにも流れます")}
          </Txt>
        ) : null}
      </ScrollView>
      {/* 書く欄 */}
      <View className="flex-row items-end gap-[8px] border-t border-line px-[12px] py-[10px]">
        {canSign ? (
          <>
            <View className="flex-1 rounded-[18px] px-[12px] py-[6px]" style={{ backgroundColor: colors.chip, minHeight: 40, justifyContent: "center" }}>
              <TextInput
                ref={inputRef}
                value={text}
                onChangeText={setText}
                placeholder={placeholder}
                placeholderTextColor={colors.sub}
                selectionColor={colors.accent}
                underlineColorAndroid="transparent"
                multiline
                maxLength={2000}
                accessibilityLabel={placeholder}
                style={{ color: colors.fg, fontSize: 15, maxHeight: 96, paddingVertical: 4, outlineStyle: "none" } as object}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={pubkey ? t("返信を送る") : t("広場に投稿する")}
              onPress={() => send(text)}
              className={`h-[40px] w-[40px] items-center justify-center rounded-full ${text.trim() ? "bg-accent" : "bg-chip"}`}
            >
              <Icon name="send" size={18} color={text.trim() ? colors.panel : colors.sub} weight={2.3} />
            </Pressable>
          </>
        ) : (
          <Pressable accessibilityRole="button" onPress={explainReadonly} className="h-[40px] flex-1 flex-row items-center gap-[8px] rounded-full bg-chip px-[14px]">
            <Icon name="lock" size={15} tone="sub" />
            <Txt tone="sub" className="text-[13px]">
              {t("読むだけのログインでは話しかけられません")}
            </Txt>
          </Pressable>
        )}
      </View>
      {!pubkey ? (
        <Pressable accessibilityRole="link" onPress={() => router.push("/compose")} className="items-center pb-[10px]">
          <Txt tone="accent" className="text-[12px] font-bold">
            {t("写真や絵文字を付けるなら：投稿画面でくわしく書く")}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );

  if (wide) return <View style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 360, zIndex: 100000 }}>{sheet}</View>;
  return (
    <View
      ref={frameRef}
      pointerEvents="box-none"
      onLayout={() => frameRef.current?.measureInWindow((_x, y) => setWindowTop(Math.max(0, Math.round(y))))}
      style={{ position: "absolute", left: 0, right: 0, bottom: 0, top: 0, zIndex: 100000 }}
    >
      <KeyboardAvoidingView behavior={keyboardAvoidBehavior} keyboardVerticalOffset={windowTop} pointerEvents="box-none" style={{ flex: 1, justifyContent: "flex-end" }}>
        {/* キーボードが出ているあいだは、残った高さをいっぱいに使う（62% のままだと会話が数 px しか見えなかった） */}
        <View style={{ maxHeight: keyboard > 0 ? "100%" : "62%" }}>{sheet}</View>
      </KeyboardAvoidingView>
    </View>
  );
}
