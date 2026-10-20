import { NDKEvent, NDKKind, getReplyTag } from "@nostr-dev-kit/ndk";
import { useEvent, useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { memo, useEffect, useMemo } from "react";
import { Pressable, View } from "react-native";

import { useNow } from "@/lib/clock";
import { displayName, formatNumber, fullTime, relativeTime, shortNpub } from "@/lib/format";
import { unreact, reactTo } from "@/nostr/actions";
import { useAccount, useCanSign } from "@/nostr/account";
import { remember } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { useNoteStats, watchStats } from "@/nostr/stats";
import { Avatar } from "../Avatar";
import { Icon, type IconName } from "../icons/Icon";
import { Txt, type Tone } from "../Txt";
import { NoteContent } from "./NoteContent";
import { openNoteMenu, openReactionPicker, openRepostMenu, quickZap, runAction } from "./noteMenu";

/** リアクションの表示：カスタム絵文字は画像、それ以外は文字。画像がわからないカスタム絵文字は :name: のまま */
export function ReactionGlyph({ label, url, size }: { label: string; url?: string; size: number }) {
  if (url) {
    return (
      <Image
        source={url}
        style={{ width: size + 4, height: size + 4 }}
        contentFit="contain"
        transition={0}
        accessibilityLabel={label}
      />
    );
  }
  return <Txt className="text-[14px] leading-[18px]">{label}</Txt>;
}

/** 名前の下に出す呼び名：NIP-05 があればそれ（_@ は省く）、なければ短い npub */
export function handleOf(profile: Record<string, unknown> | undefined | null, pubkey: string): string {
  const nip05 = typeof profile?.nip05 === "string" ? profile.nip05.trim() : "";
  return nip05 ? nip05.replace(/^_@/, "") : shortNpub(pubkey);
}

/** 一覧の行の名前・呼び名・時刻（アイコンは左の列に出す） */
function NameLine({ pubkey, createdAt }: { pubkey: string; createdAt?: number }) {
  const profile = useProfileValue(pubkey);
  const now = useNow();
  return (
    <View className="flex-row items-baseline gap-[6px]">
      <Txt
        tone="encre"
        className="shrink text-[15px]"
        numberOfLines={1}
        onPress={() => router.push(`/user/${pubkey}`)}
        accessibilityRole="link"
      >
        {displayName(profile, pubkey)}
      </Txt>
      <Txt tone="dim" className="shrink text-[11px]" numberOfLines={1}>
        {handleOf(profile, pubkey)}
      </Txt>
      <Txt tone="dim" className="ml-auto shrink-0 pl-[4px] text-[11px]">
        {relativeTime(createdAt, now)}
      </Txt>
    </View>
  );
}

/** アイコン（押すとプロフィール） */
function AvatarLink({ pubkey, size }: { pubkey: string; size: number }) {
  const profile = useProfileValue(pubkey);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${displayName(profile, pubkey)} のプロフィール`}
      onPress={() => router.push(`/user/${pubkey}`)}
      hitSlop={4}
    >
      <Avatar pubkey={pubkey} size={size} />
    </Pressable>
  );
}

/** スレッドの主役の投稿の見出し：大きめのアイコンと、名前・呼び名を 2 段で */
function FocusAuthor({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <View className="flex-row items-center gap-[10px]">
      <AvatarLink pubkey={pubkey} size={48} />
      <View className="flex-1 gap-[2px]">
        <Txt
          tone="encre"
          className="text-[17px]"
          numberOfLines={1}
          onPress={() => router.push(`/user/${pubkey}`)}
          accessibilityRole="link"
        >
          {displayName(profile, pubkey)}
        </Txt>
        <Txt tone="dim" className="text-[12px]" numberOfLines={1}>
          {handleOf(profile, pubkey)}
        </Txt>
      </View>
    </View>
  );
}

/** 左の列の幅（アイコン 44 ＋ すき間 10）。リポストの見出しなどをそろえるのに使う */
const AVATAR = 44;
const GUTTER = 10;

function ReplyContext({ event }: { event: NDKEvent }) {
  const tag = getReplyTag(event);
  const pTag = event.tags.find((t) => t[0] === "p" && t[1] !== event.pubkey)?.[1];
  const profile = useProfileValue(pTag);
  if (!tag) return null;
  return (
    <View className="flex-row items-center gap-[4px]">
      <Icon name="reply" size={12} tone="dim" />
      <Txt tone="dim" className="shrink text-[11px]" numberOfLines={1}>
        {pTag ? `${displayName(profile, pTag)} への返信` : "返信"}
      </Txt>
    </View>
  );
}

function Action({
  icon,
  label,
  labelUrl,
  count,
  tone,
  onPress,
  onLongPress,
  a11y,
}: {
  icon?: IconName;
  /** アイコンの代わりに出す文字（絵文字のリアクションなど） */
  label?: string;
  /** label がカスタム絵文字（:shortcode:）のときの画像 */
  labelUrl?: string;
  count?: string;
  tone: Tone;
  onPress?: () => void;
  onLongPress?: () => void;
  a11y: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      disabled={!onPress && !onLongPress}
      hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={300}
      className="min-w-[44px] flex-row items-center gap-[5px]"
    >
      {({ pressed }) => (
        <>
          {label ? (
            <ReactionGlyph label={label} url={labelUrl} size={16} />
          ) : icon ? (
            <Icon name={icon} size={16} tone={pressed ? "encre" : tone} />
          ) : null}
          {count !== undefined ? (
            <Txt tone={pressed ? "encre" : tone} className="text-[12px]">
              {count}
            </Txt>
          ) : null}
        </>
      )}
    </Pressable>
  );
}

/** 返信・リポスト・いいね・Zap と、その他のメニュー。読み取り専用のときは数だけ */
export function NoteActions({ event, name }: { event: NDKEvent; name: string }) {
  const s = useNoteStats(event.id);
  const canSign = useCanSign();
  const emoji = s.myReaction && s.myReaction !== "+" ? s.myReaction : undefined;

  const onLike = () => {
    if (s.likedByMe) runAction(() => unreact(event), "取り消しました");
    else runAction(() => reactTo(event), "いいねしました");
  };

  return (
    <View className="flex-row items-center gap-[10px]">
      <Action
        icon="reply"
        count={String(s.replies)}
        tone="dim"
        a11y={`返信 ${s.replies}件。返信する`}
        onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: event.id } }) : undefined}
      />
      <Action
        icon="repost"
        count={String(s.reposts)}
        tone={s.repostedByMe ? "creme" : "dim"}
        a11y={`リポスト ${s.reposts}件${s.repostedByMe ? "、リポスト済み" : ""}`}
        onPress={canSign ? () => openRepostMenu(event) : undefined}
      />
      <Action
        icon={s.likedByMe ? "heart-filled" : "heart"}
        label={emoji}
        labelUrl={emoji ? s.emojiUrls[emoji] : undefined}
        count={String(s.likes)}
        tone={s.likedByMe ? "creme" : "dim"}
        a11y={`いいね ${s.likes}件${s.likedByMe ? "、リアクション済み。もう一度押すと取り消し" : ""}。長押しで絵文字`}
        onPress={canSign ? onLike : undefined}
        onLongPress={canSign ? () => openReactionPicker(event) : undefined}
      />
      <Action
        icon={s.zappedByMe ? "zap-filled" : "zap"}
        count={formatNumber(s.zapSats)}
        tone={s.zappedByMe || s.zapSats > 0 ? "encre" : "dim"}
        a11y={`Zap ${s.zapSats} sats。長押しで既定の金額をすぐ送る`}
        onPress={canSign ? () => router.push({ pathname: "/zap", params: { event: event.id } }) : undefined}
        onLongPress={canSign ? () => quickZap(event) : undefined}
      />
      <View className="flex-1" />
      <Action icon="more" tone="dim" a11y="その他の操作" onPress={() => openNoteMenu(event, name)} />
    </View>
  );
}

/** スレッドの主役の投稿だけに出す：絵文字ごとの数と、正確な日時 */
function FocusMeta({ event }: { event: NDKEvent }) {
  const s = useNoteStats(event.id);
  const emojis = Object.entries(s.emojis).sort((a, b) => b[1] - a[1]);
  return (
    <View className="gap-[6px]">
      {emojis.length > 0 ? (
        <View className="flex-row flex-wrap gap-[6px]">
          {emojis.map(([e, n]) => (
            <View key={e} className="flex-row items-center gap-[4px] border border-line px-[6px] py-[2px]">
              <ReactionGlyph label={e} url={s.emojiUrls[e]} size={16} />
              <Txt tone="dim" className="text-[11px]">
                {n}
              </Txt>
            </View>
          ))}
        </View>
      ) : null}
      <Txt tone="dim" className="text-[11px]">
        {fullTime(event.created_at)}
      </Txt>
    </View>
  );
}

type BodyProps = {
  event: NDKEvent;
  showStats?: boolean;
  /** スレッドの中では返信先が上に見えているので「〜への返信」を出さない */
  hideReplyContext?: boolean;
  /** スレッドの主役：大きめのアバター、全文、文字の選択、日時 */
  focus?: boolean;
};

/** 1 件の投稿（kind 1）の中身 */
export function NoteBody({ event, showStats = true, hideReplyContext, focus }: BodyProps) {
  remember(event);
  const profile = useProfileValue(event.pubkey);
  const name = displayName(profile, event.pubkey);

  if (focus) {
    return (
      <View className="gap-[10px]">
        <FocusAuthor pubkey={event.pubkey} />
        {hideReplyContext ? null : <ReplyContext event={event} />}
        <NoteContent key={event.id} event={event} selectable size="lg" />
        <FocusMeta event={event} />
        {showStats ? <NoteActions event={event} name={name} /> : null}
      </View>
    );
  }

  // 左にアイコン、右に名前・本文・操作の 2 列
  return (
    <View className="flex-row" style={{ gap: GUTTER }}>
      <AvatarLink pubkey={event.pubkey} size={AVATAR} />
      <View className="flex-1 gap-[5px]">
        <NameLine pubkey={event.pubkey} createdAt={event.created_at} />
        {hideReplyContext ? null : <ReplyContext event={event} />}
        {/* 一覧の行は使い回されるので、投稿ごとに作り直す（閲覧注意を開いた状態などを持ち越さない） */}
        <NoteContent key={event.id} event={event} collapse />
        {showStats ? (
          <View className="pt-[2px]">
            <NoteActions event={event} name={name} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

function RepostHeader({ reposters, createdAt }: { reposters: string[]; createdAt?: number }) {
  const first = useProfileValue(reposters[0]);
  const second = useProfileValue(reposters[1]);
  const now = useNow();
  const names = [displayName(first, reposters[0]), ...(reposters[1] ? [displayName(second, reposters[1])] : [])];
  const rest = reposters.length - names.length;
  return (
    <View className="flex-row items-center" style={{ gap: GUTTER }}>
      {/* アイコンの列の右端にそろえる */}
      <View style={{ width: AVATAR, alignItems: "flex-end" }}>
        <Icon name="repost" size={16} tone="dim" />
      </View>
      <Txt tone="dim" className="shrink text-[12px]" numberOfLines={1}>
        {names.join("、")}
        {rest > 0 ? ` ほか${rest}人` : ""} がリポスト · {relativeTime(createdAt, now)}
      </Txt>
    </View>
  );
}

/** リポストの中の投稿。タップでスレッド、長押しでその投稿のメニュー */
function InnerNote({ event }: { event: NDKEvent }) {
  const profile = useProfileValue(event.pubkey);
  return (
    <Pressable
      onPress={() => router.push(`/thread/${event.id}`)}
      onLongPress={() => openNoteMenu(event, displayName(profile, event.pubkey))}
      delayLongPress={350}
    >
      <NoteBody event={event} />
    </Pressable>
  );
}

function RepostedNote({ repost, reposters }: { repost: NDKEvent; reposters: string[] }) {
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
  const me = useAccount((s) => s.pubkey);

  useEffect(() => {
    if (inner) watchStats([inner.id], me);
  }, [inner, me]);

  return (
    <View className="gap-[6px]">
      <RepostHeader reposters={reposters.length > 0 ? reposters : [repost.pubkey]} createdAt={repost.created_at} />
      {inner ? (
        <InnerNote event={inner} />
      ) : (
        <Txt tone="dim" className="text-[12px]">
          {inner === null ? "[ 元の投稿が見つかりません ]" : "[ 読み込み中… ]"}
        </Txt>
      )}
    </View>
  );
}

type RowProps = {
  event: NDKEvent;
  highlight?: boolean;
  /** 同じ投稿をリポストした人（新しい順）。リポストの行だけ */
  reposters?: string[];
  hideReplyContext?: boolean;
  focus?: boolean;
};

const isRepost = (e: NDKEvent) => e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost;

/** タイムラインの 1 行（投稿またはリポスト）。タップでスレッド、長押しでメニュー */
export const NoteRow = memo(
  function NoteRow({ event, highlight, reposters, hideReplyContext, focus }: RowProps) {
    const repost = isRepost(event);
    const profile = useProfileValue(event.pubkey);
    return (
      <Pressable
        onPress={repost || focus ? undefined : () => router.push(`/thread/${event.id}`)}
        onLongPress={repost ? undefined : () => openNoteMenu(event, displayName(profile, event.pubkey))}
        delayLongPress={350}
        className={`p-[12px] ${highlight ? "bg-grid" : ""}`}
        accessibilityHint={focus ? undefined : "タップでスレッドを開きます。長押しでメニュー"}
      >
        {repost ? (
          <RepostedNote repost={event} reposters={reposters ?? []} />
        ) : (
          <NoteBody event={event} hideReplyContext={hideReplyContext} focus={focus} />
        )}
      </Pressable>
    );
  },
  (a, b) =>
    a.event === b.event &&
    a.highlight === b.highlight &&
    a.hideReplyContext === b.hideReplyContext &&
    a.focus === b.focus &&
    (a.reposters ?? []).join() === (b.reposters ?? []).join(),
);
