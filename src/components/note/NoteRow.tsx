import { NDKEvent, NDKKind, getReplyTag } from "@nostr-dev-kit/ndk";
import { useEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useEffect, useMemo } from "react";
import { Alert, Pressable, View } from "react-native";

import { displayName, formatNumber, relativeTime, shortNpub } from "@/lib/format";
import { ndk } from "@/nostr/ndk";
import { announce, feedback } from "@/lib/feedback";
import { reactTo, repost } from "@/nostr/actions";
import { useAccount, useCanSign } from "@/nostr/account";
import { remember } from "@/nostr/eventCache";
import { useNoteStats, watchStats } from "@/nostr/stats";
import { Txt } from "../Txt";
import { NoteContent } from "./NoteContent";

function AuthorLine({ pubkey, createdAt }: { pubkey: string; createdAt?: number }) {
  const profile = useProfileValue(pubkey);
  return (
    <View className="flex-row items-baseline gap-[8px]">
      <Txt
        tone="encre"
        className="shrink text-[15px]"
        numberOfLines={1}
        onPress={() => router.push(`/user/${pubkey}`)}
        accessibilityRole="link"
      >
        {displayName(profile, pubkey)}
      </Txt>
      <Txt tone="dim" className="text-[11px]" numberOfLines={1}>
        {shortNpub(pubkey)} · {relativeTime(createdAt)}
      </Txt>
    </View>
  );
}

function ReplyContext({ event }: { event: NDKEvent }) {
  const tag = getReplyTag(event);
  const pTag = event.tags.find((t) => t[0] === "p" && t[1] !== event.pubkey)?.[1];
  const profile = useProfileValue(pTag);
  if (!tag) return null;
  return (
    <Txt tone="dim" className="text-[11px]" numberOfLines={1}>
      ↩ {pTag ? `${displayName(profile, pTag)} への返信` : "返信"}
    </Txt>
  );
}

function Action({
  label,
  count,
  tone,
  onPress,
  a11y,
}: {
  label: string;
  count: string;
  tone: "dim" | "creme" | "encre";
  onPress?: () => void;
  a11y: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      disabled={!onPress}
      hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
      onPress={onPress}
    >
      {({ pressed }) => (
        <Txt tone={pressed ? "encre" : tone} className="text-[12px]">
          {label} {count}
        </Txt>
      )}
    </Pressable>
  );
}

/** 返信・リポスト・いいね・Zap。読み取り専用のときは数だけ */
function NoteActions({ event }: { event: NDKEvent }) {
  const s = useNoteStats(event.id);
  const canSign = useCanSign();

  const run = (fn: () => Promise<void>, done: string) => () => {
    fn()
      .then(() => {
        feedback.sent();
        announce(done);
      })
      .catch((e: unknown) => {
        feedback.error();
        Alert.alert("送信できませんでした", e instanceof Error ? e.message : String(e));
      });
  };

  const onRepost = () =>
    Alert.alert("リポストしますか？", undefined, [
      { text: "やめる", style: "cancel" },
      { text: "リポスト", onPress: run(() => repost(event), "リポストしました") },
    ]);

  return (
    <View className="flex-row gap-[18px]">
      <Action
        label="↩"
        count={String(s.replies)}
        tone="dim"
        a11y={`返信 ${s.replies}件。返信する`}
        onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: event.id } }) : undefined}
      />
      <Action
        label="⟲"
        count={String(s.reposts)}
        tone={s.repostedByMe ? "creme" : "dim"}
        a11y={`リポスト ${s.reposts}件${s.repostedByMe ? "、リポスト済み" : ""}`}
        onPress={canSign && !s.repostedByMe ? onRepost : undefined}
      />
      <Action
        label="♥"
        count={String(s.likes)}
        tone={s.likedByMe ? "creme" : "dim"}
        a11y={`いいね ${s.likes}件${s.likedByMe ? "、いいね済み" : ""}`}
        onPress={canSign && !s.likedByMe ? run(() => reactTo(event), "いいねしました") : undefined}
      />
      <Action
        label="⚡"
        count={formatNumber(s.zapSats)}
        tone={s.zappedByMe ? "encre" : "dim"}
        a11y={`Zap ${s.zapSats} sats`}
        onPress={canSign ? () => router.push({ pathname: "/zap", params: { event: event.id } }) : undefined}
      />
    </View>
  );
}

/** 1 件の投稿（kind 1）。タップでスレッドへ */
export function NoteBody({ event, showStats = true }: { event: NDKEvent; showStats?: boolean }) {
  remember(event);
  return (
    <View className="gap-[6px]">
      <AuthorLine pubkey={event.pubkey} createdAt={event.created_at} />
      <ReplyContext event={event} />
      <NoteContent content={event.content} />
      {showStats ? <NoteActions event={event} /> : null}
    </View>
  );
}

function RepostedNote({ repost }: { repost: NDKEvent }) {
  // リポストの中身は content の JSON。入っていなければ e タグから取りに行く
  const embedded = useMemo(() => {
    try {
      const raw = JSON.parse(repost.content);
      if (raw?.id && raw?.pubkey && raw?.kind === NDKKind.Text) return new NDKEvent(ndk, raw);
    } catch {
      // 空のこともある
    }
    return null;
  }, [repost]);
  const targetId = repost.tagValue("e");
  const fetched = useEvent(embedded || !targetId ? false : targetId);
  const inner = embedded ?? fetched;
  const reposter = useProfileValue(repost.pubkey);
  const me = useAccount((s) => s.pubkey);

  useEffect(() => {
    if (inner) watchStats([inner.id], me);
  }, [inner, me]);

  return (
    <View className="gap-[6px]">
      <Txt tone="dim" className="text-[11px]" numberOfLines={1}>
        ⟲ {displayName(reposter, repost.pubkey)} がリポスト · {relativeTime(repost.created_at)}
      </Txt>
      {inner ? (
        <Pressable onPress={() => router.push(`/thread/${inner.id}`)}>
          <NoteBody event={inner} />
        </Pressable>
      ) : (
        <Txt tone="dim" className="text-[12px]">
          {inner === null ? "[ 元の投稿が見つかりません ]" : "[ 読み込み中… ]"}
        </Txt>
      )}
    </View>
  );
}

/** タイムラインの 1 行（投稿またはリポスト） */
export const NoteRow = memo(function NoteRow({ event, highlight }: { event: NDKEvent; highlight?: boolean }) {
  const isRepost = event.kind === NDKKind.Repost || event.kind === NDKKind.GenericRepost;
  return (
    <Pressable
      onPress={isRepost ? undefined : () => router.push(`/thread/${event.id}`)}
      className={`p-[12px] ${highlight ? "bg-grid" : ""}`}
    >
      {isRepost ? <RepostedNote repost={event} /> : <NoteBody event={event} />}
    </Pressable>
  );
});
