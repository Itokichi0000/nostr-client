// Kemuri のコメント（みんなの Kemuri の公開のコメント・リアクション）を出す部品。
//   - StoryPanel：Kemuri の上に、下から出すパネルの入れもの（いつもの色。背景を押す・✕ で閉じる）
//   - CommentList：コメントの一覧（返信は親の下に字下げ。たたんだものは押すと見える。公開のコメントにはハート）
//   - CommentsPanel：みんなのコメントとリアクションの数・コメントを打つ欄（返信先つき）
//   - CommentStream：見ているあいだに、画面の左下へコメントがふわっと流れてくる（1 回きりの登場の動きだけ。見えているあいだだけ）
// データは nostr/storyComments.ts（useStoryComments・useStoryReactions・commentOnStory）
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Keyboard, Pressable, ScrollView, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Enter } from "@/components/Enter";
import { Kick, useRiseCount } from "@/components/Flair";
import { Icon } from "@/components/icons/Icon";
import { ReactionGlyph } from "@/components/note/ReactionChips";
import { explainReadonly, toggleQuickReaction } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { displayName, relativeTime } from "@/lib/format";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount } from "@/nostr/account";
import { useNoteStats, watchStats } from "@/nostr/stats";
import { commentOnStory, type StoryComment, type StoryReactions } from "@/nostr/storyComments";
import type { Story } from "@/nostr/stories";
import { useTheme } from "@/theme/ThemeProvider";

/** Kemuri の上に、下から出すパネル */
export function StoryPanel({
  title,
  onClose,
  bottom,
  footer,
  children,
}: {
  title: string;
  onClose: () => void;
  /** 下の余白（ホームのインジケーター・キーボード） */
  bottom: number;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="absolute inset-0 justify-end" style={{ backgroundColor: "rgba(0,0,0,0.35)" }}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} onPress={onClose} className="absolute inset-0" />
      <Enter playKey={title} kind="rise" style={{ maxHeight: "78%" }}>
        <View className="rounded-t-[22px] bg-panel" style={{ paddingBottom: bottom, maxHeight: "100%" }} accessibilityViewIsModal>
          <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} onPress={onClose} className="items-center pb-[6px] pt-[8px]" hitSlop={8}>
            <View className="h-[5px] w-[40px] rounded-full bg-line" />
          </Pressable>
          <View className="flex-row items-center px-[16px] pb-[8px]">
            <Txt className="flex-1 text-[16px] font-bold" numberOfLines={1}>
              {title}
            </Txt>
            <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} onPress={onClose} hitSlop={10} className="p-[4px]">
              <Icon name="close" size={20} tone="sub" />
            </Pressable>
          </View>
          {children}
          {footer}
        </View>
      </Enter>
    </View>
  );
}

/** リアクションの数を、多い順に並べた札（絵文字と数） */
export function ReactionSummary({ reactions }: { reactions: StoryReactions }) {
  const top = useMemo(
    () =>
      Object.entries(reactions.counts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8),
    [reactions.counts],
  );
  if (top.length === 0) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingBottom: 8 }}>
      {top.map(([label, n]) => (
        <View
          key={label}
          className="h-[32px] flex-row items-center gap-[4px] rounded-full bg-chip px-[10px]"
          accessibilityLabel={t("{emoji} {n} 件", { emoji: label === "+" ? "❤️" : label, n })}
        >
          <ReactionGlyph label={label === "+" ? "❤️" : label} url={Object.hasOwn(reactions.urls, label) ? reactions.urls[label] : undefined} size={18} />
          <Txt className="text-[13px] font-bold" tone="sub">
            {n}
          </Txt>
        </View>
      ))}
    </ScrollView>
  );
}

/** コメント 1 件 */
function CommentRow({ c, depth, canHeart, onReply }: { c: StoryComment; depth: number; canHeart: boolean; onReply?: (c: StoryComment) => void }) {
  const profile = useProfileValue(c.pubkey);
  const name = displayName(profile, c.pubkey);
  const [open, setOpen] = useState(false);
  const stats = useNoteStats(c.id);
  const kick = useRiseCount(stats.likedByMe);
  const hidden = !!c.folded && !open;
  return (
    <View className="flex-row gap-[10px] py-[8px]" style={{ paddingLeft: 16 + depth * 38, paddingRight: 12 }}>
      <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィール", { name })} onPress={() => router.push(`/user/${c.pubkey}`)}>
        <Avatar pubkey={c.pubkey} size={depth ? 26 : 32} />
      </Pressable>
      <View className="flex-1" style={{ minWidth: 0 }}>
        <View className="flex-row items-center gap-[6px]">
          <Txt className="shrink text-[13px] font-bold" numberOfLines={1}>
            {name}
          </Txt>
          <Txt className="text-[12px]" tone="sub">
            {relativeTime(c.createdAt)}
          </Txt>
          {c.sealed ? (
            <Txt className="text-[11px]" tone="sub">
              {t("· 本人にだけ")}
            </Txt>
          ) : null}
        </View>
        {hidden ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("たたんだコメントを見る")} onPress={() => setOpen(true)}>
            <Txt className="text-[13px] leading-[19px]" tone="sub">
              {t("たたんだコメント（押すと見えます）")}
            </Txt>
          </Pressable>
        ) : (
          <Txt className="text-[14px] leading-[20px]" accessibilityLabel={t("{name} のコメント：{text}", { name, text: c.text })}>
            {c.text}
          </Txt>
        )}
        {onReply && !hidden ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("{name} に返信", { name })} onPress={() => onReply(c)} hitSlop={6} className="mt-[2px] self-start">
            <Txt className="text-[12px] font-bold" tone="sub">
              {t("返信")}
            </Txt>
          </Pressable>
        ) : null}
      </View>
      {canHeart && !c.sealed && c.event.sig ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={stats.likedByMe ? t("コメントのいいねを取り消す") : t("コメントにいいね")}
          hitSlop={8}
          onPress={() => toggleQuickReaction(c.event)}
          className="items-center pt-[4px]"
          style={{ width: 30 }}
        >
          <Kick fire={kick} kind="bump">
            <Icon name={stats.likedByMe ? "heart-filled" : "heart"} size={16} tone={stats.likedByMe ? "hot" : "sub"} />
          </Kick>
          {stats.likes > 0 ? (
            <Txt className="text-[11px]" tone="sub">
              {stats.likes}
            </Txt>
          ) : null}
        </Pressable>
      ) : null}
    </View>
  );
}

/** コメントの一覧（返信は親の下）。onReply を渡すと「返信」が出る */
export function CommentList({ comments, canHeart, onReply, empty }: { comments: StoryComment[]; canHeart: boolean; onReply?: (c: StoryComment) => void; empty: string }) {
  const me = useAccount((s) => s.pubkey);
  const posts = useMemo(() => comments.filter((c) => !c.sealed && c.event.sig).map((c) => c.event), [comments]);
  useEffect(() => {
    if (canHeart && posts.length) watchStats(posts, me);
  }, [posts, me, canHeart]);
  // 返信を親の下に並べる（親が見つからない返信は、いちばん上の段に）
  const rows = useMemo(() => {
    const byId = new Map(comments.map((c) => [c.id, c]));
    const kids = new Map<string, StoryComment[]>();
    const top: StoryComment[] = [];
    for (const c of comments) {
      if (c.parent && byId.has(c.parent)) kids.set(c.parent, [...(kids.get(c.parent) ?? []), c]);
      else top.push(c);
    }
    const out: { c: StoryComment; depth: number }[] = [];
    for (const c of top) {
      out.push({ c, depth: 0 });
      for (const k of kids.get(c.id) ?? []) out.push({ c: k, depth: 1 });
    }
    return out;
  }, [comments]);
  if (rows.length === 0)
    return (
      <View className="items-center px-[24px] py-[28px]">
        <Txt className="text-center text-[14px] leading-[20px]" tone="sub">
          {empty}
        </Txt>
      </View>
    );
  return (
    <>
      {rows.map(({ c, depth }) => (
        <CommentRow key={c.id} c={c} depth={depth} canHeart={canHeart} onReply={onReply} />
      ))}
    </>
  );
}

/** みんなの Kemuri のコメント（一覧と、打つ欄） */
export function CommentsPanel({
  story,
  comments,
  reactions,
  canSign,
  bottom,
  onClose,
}: {
  story: Story;
  comments: StoryComment[];
  reactions: StoryReactions;
  canSign: boolean;
  bottom: number;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const [text, setText] = useState("");
  const [to, setTo] = useState<StoryComment | null>(null);
  const [sending, setSending] = useState(false);
  const toProfile = useProfileValue(to?.pubkey);
  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    if (!canSign) return explainReadonly();
    if (stopIfSecret(body)) return;
    setSending(true);
    try {
      await commentOnStory(story, body, to?.event ?? null);
      feedback.sent();
      setText("");
      setTo(null);
      Keyboard.dismiss();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setSending(false);
    }
  };
  const footer = (
    <View className="border-t border-line px-[12px] pt-[8px]">
      {to ? (
        <View className="flex-row items-center pb-[6px]">
          <Txt className="flex-1 text-[12px]" tone="sub" numberOfLines={1}>
            {t("{name} に返信", { name: displayName(toProfile, to.pubkey) })}
          </Txt>
          <Pressable accessibilityRole="button" accessibilityLabel={t("返信をやめる")} onPress={() => setTo(null)} hitSlop={8}>
            <Icon name="close" size={16} tone="sub" />
          </Pressable>
        </View>
      ) : null}
      <View className="flex-row items-center gap-[8px] pb-[8px]">
        <TextInput
          value={text}
          onChangeText={setText}
          maxLength={1000}
          placeholder={t("コメントを追加…")}
          placeholderTextColor={colors.sub}
          accessibilityLabel={t("コメントを追加")}
          underlineColorAndroid="transparent"
          maxFontSizeMultiplier={1.4}
          onSubmitEditing={() => void send()}
          className="h-[42px] flex-1 rounded-full bg-chip px-[16px] text-[14px]"
          style={{ color: colors.fg, outlineStyle: "none" } as object}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("コメントを送る")}
          disabled={!text.trim() || sending}
          onPress={() => void send()}
          className="h-[42px] w-[42px] items-center justify-center rounded-full bg-accent"
          style={{ opacity: !text.trim() || sending ? 0.5 : 1 }}
        >
          <Icon name="send" size={18} tone="panel" />
        </Pressable>
      </View>
    </View>
  );
  return (
    <StoryPanel title={t("コメント {n} 件", { n: comments.length })} onClose={onClose} bottom={bottom} footer={footer}>
      <ReactionSummary reactions={reactions} />
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ flexGrow: 0 }} contentContainerStyle={{ paddingBottom: 8 }}>
        <CommentList comments={comments} canHeart={canSign} onReply={canSign ? setTo : undefined} empty={t("まだコメントはありません。最初のコメントをどうぞ")} />
      </ScrollView>
    </StoryPanel>
  );
}

/** 流してから消すまで */
const STREAM_MS = 5500;
/** 一度に出す数 */
const STREAM_MAX = 3;

/**
 * 見ているあいだに、画面の左下へコメントがふわっと流れてくる（Instagram のライブのような見せ方）。
 * 開いたときは新しいもの 3 つを順に、そのあと届いたものは届いたときに。出てから 5.5 秒で消える
 */
export function CommentStream({ comments, hidden }: { comments: StoryComment[]; hidden: boolean }) {
  const visibleComments = useMemo(() => comments.filter((c) => !c.folded), [comments]);
  const [queue, setQueue] = useState<{ c: StoryComment; at: number }[]>([]);
  const [seen, setSeen] = useState<Set<string> | null>(null);
  // はじめて見たとき：新しいもの 3 つを順に。そのあとは、まだ出していないものを足す
  if (seen === null) {
    const first = visibleComments.slice(-STREAM_MAX);
    setSeen(new Set(visibleComments.map((c) => c.id)));
    if (first.length) setQueue(first.map((c, i) => ({ c, at: i * 700 })));
  } else {
    const fresh = visibleComments.filter((c) => !seen.has(c.id));
    if (fresh.length) {
      const next = new Set(seen);
      fresh.forEach((c) => next.add(c.id));
      setSeen(next);
      setQueue((q) => [...q, ...fresh.map((c) => ({ c, at: 0 }))].slice(-STREAM_MAX));
    }
  }
  if (queue.length === 0) return null;
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 12, right: 90, bottom: 8, gap: 6, opacity: hidden ? 0 : 1 }} accessibilityLabel={t("流れてくるコメント")}>
      {queue.map(({ c, at }) => (
        <StreamItem key={c.id} c={c} delay={at} onDone={() => setQueue((q) => q.filter((x) => x.c.id !== c.id))} />
      ))}
    </View>
  );
}

function StreamItem({ c, delay, onDone }: { c: StoryComment; delay: number; onDone: () => void }) {
  const profile = useProfileValue(c.pubkey);
  useEffect(() => {
    const timer = setTimeout(onDone, STREAM_MS + delay);
    return () => clearTimeout(timer);
    // 出したときに 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Enter playKey={c.id} kind="send" delay={delay}>
      <View className="flex-row items-center gap-[8px] self-start rounded-full py-[5px] pl-[5px] pr-[12px]" style={{ backgroundColor: "rgba(0,0,0,0.45)", maxWidth: "100%" }}>
        <Avatar pubkey={c.pubkey} size={24} />
        <Txt className="shrink text-[13px] leading-[18px]" style={{ color: "#fff" }} numberOfLines={2}>
          <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
            {displayName(profile, c.pubkey)}{" "}
          </Txt>
          {c.text}
        </Txt>
      </View>
    </Enter>
  );
}
