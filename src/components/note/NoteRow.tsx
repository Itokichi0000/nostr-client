import { NDKEvent, NDKKind, getReplyTag } from "@nostr-dev-kit/ndk";
import { useEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useEffect, useMemo } from "react";
import { Pressable, View } from "react-native";

import { displayName, formatNumber, relativeTime, shortNpub } from "@/lib/format";
import { ndk } from "@/nostr/ndk";
import { useAccount } from "@/nostr/account";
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

function Stats({ id }: { id: string }) {
  const s = useNoteStats(id);
  return (
    <View className="flex-row gap-[18px]" accessibilityLabel={`返信 ${s.replies}、リポスト ${s.reposts}、いいね ${s.likes}、Zap ${s.zapSats} sats`}>
      <Txt tone="dim" className="text-[12px]">
        ↩ {s.replies}
      </Txt>
      <Txt tone={s.repostedByMe ? "creme" : "dim"} className="text-[12px]">
        ⟲ {s.reposts}
      </Txt>
      <Txt tone={s.likedByMe ? "creme" : "dim"} className="text-[12px]">
        ♥ {s.likes}
      </Txt>
      <Txt tone={s.zappedByMe ? "encre" : "dim"} className="text-[12px]">
        ⚡ {formatNumber(s.zapSats)}
      </Txt>
    </View>
  );
}

/** 1 件の投稿（kind 1）。タップでスレッドへ */
export function NoteBody({ event, showStats = true }: { event: NDKEvent; showStats?: boolean }) {
  return (
    <View className="gap-[6px]">
      <AuthorLine pubkey={event.pubkey} createdAt={event.created_at} />
      <ReplyContext event={event} />
      <NoteContent content={event.content} />
      {showStats ? <Stats id={event.id} /> : null}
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
