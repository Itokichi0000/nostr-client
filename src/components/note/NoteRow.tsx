import { NDKEvent, NDKKind, getReplyTag, nip19 } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";

import { useWide } from "@/hooks/useWide";
import { useNow } from "@/lib/clock";
import { usePrefs } from "@/lib/prefs";
import { displayName, formatNumber, fullTime, relativeTime, shortNpub } from "@/lib/format";
import { unreact, reactTo } from "@/nostr/actions";
import { useAccount, useCanSign } from "@/nostr/account";
import { remember, useFetchEvent } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { useTheme } from "@/theme/ThemeProvider";
import { reactionLabel, useNoteStats, useStatsStore, watchStats } from "@/nostr/stats";
import { stampByShortcode } from "@/nostr/stamps";
import { readPoll } from "@/nostr/polls";
import { readVoice } from "@/nostr/voice";
import { Avatar } from "../Avatar";
import { Bump } from "../motion";
import { Icon, type IconName } from "../icons/Icon";
import { Txt, type Tone } from "../Txt";
import { NoteContent } from "./NoteContent";
import { PollCard } from "./PollCard";
import { VoicePlayer } from "./VoicePlayer";
import { explainReadonly, openNoteMenu, openReactionPicker, openRepostMenu, quickZap, runAction, toggleQuickReaction } from "./noteMenu";
import { puff } from "./Puffs";
import { SwipeRow, useTapOrDouble } from "./SwipeRow";

/** リアクションの表示：カスタム絵文字は画像、それ以外は文字。画像がわからないカスタム絵文字は :name: のまま */
export function ReactionGlyph({ label, url: remote, size }: { label: string; url?: string; size: number }) {
  // のろしスタンプはアプリに同梱の絵を使う（画像の URL が付いていなくても、読み込みを待たずに出せる）
  const stamp = stampByShortcode(label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1] ?? "");
  const url = stamp?.uri ?? remote;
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
  return <Txt style={{ fontSize: size, lineHeight: size + 5 }}>{label}</Txt>;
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
        className="shrink text-[15px] font-bold"
        numberOfLines={1}
        onPress={() => router.push(`/user/${pubkey}`)}
        accessibilityRole="link"
      >
        {displayName(profile, pubkey)}
      </Txt>
      <Txt tone="sub" className="shrink text-[12.5px]" numberOfLines={1}>
        {handleOf(profile, pubkey)}
      </Txt>
      <Txt tone="sub" className="ml-auto shrink-0 pl-[4px] text-[12.5px]">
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
          className="text-[17px] font-bold"
          numberOfLines={1}
          onPress={() => router.push(`/user/${pubkey}`)}
          accessibilityRole="link"
        >
          {displayName(profile, pubkey)}
        </Txt>
        <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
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
  // 返信先の人：e タグに作者が書いてあればそれ、なければ最後の p タグ（返信先の作者は最後に付けるのがふつう）
  const others = event.tags.filter((t) => t[0] === "p" && t[1] && t[1] !== event.pubkey).map((t) => t[1]);
  const pTag = (tag?.[4] && tag[4] !== event.pubkey ? tag[4] : undefined) ?? others.at(-1);
  const profile = useProfileValue(pTag);
  if (!tag) return null;
  return (
    <View className="flex-row items-center gap-[4px]">
      <Icon name="reply" size={12} tone="sub" />
      <Txt tone="sub" className="shrink text-[11px]" numberOfLines={1}>
        {pTag ? `${displayName(profile, pTag)} への返信` : "返信"}
      </Txt>
    </View>
  );
}

function Action({
  icon,
  glyph,
  bump = false,
  count,
  tone,
  onPress,
  onLongPress,
  a11y,
}: {
  icon: IconName;
  /** アイコンの代わりに出すもの（自分が送ったスタンプなど） */
  glyph?: ReactNode;
  /** true になった瞬間に弾む */
  bump?: boolean;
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
      className="min-w-[34px] flex-row items-center gap-[5px]"
    >
      {({ pressed }) => (
        <>
          <Bump on={bump}>{glyph ?? <Icon name={icon} size={18} tone={pressed ? "accent" : tone} />}</Bump>
          {count ? (
            <Txt tone={pressed ? "accent" : tone} className="text-[12.5px] font-bold">
              {count}
            </Txt>
          ) : null}
        </>
      )}
    </Pressable>
  );
}

/** ♥（content が + のいいね）は絵文字のハートで出す */
const glyphLabel = (label: string) => (label === "♥" ? "❤️" : label);

/**
 * 押されたリアクションのボタン（Misskey と同じ）。数の多い順に並べ、自分が押したものはオレンジで塗る。
 * 押すと同じ絵文字で自分も反応する（もう一度押すと取り消し、別の絵文字を押すと付け替え）
 */
export function Reactions({ event, max = 8 }: { event: NDKEvent; max?: number }) {
  const s = useNoteStats(event.id);
  const canSign = useCanSign();
  const list = Object.entries(s.emojis)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max);
  if (list.length === 0) return null;
  const mine = s.likedByMe ? reactionLabel(s.myReaction ?? "+") : null;

  const press = (label: string) => {
    if (!canSign) return explainReadonly();
    if (mine === label) return runAction(() => unreact(event), "取り消しました");
    const content = label === "♥" ? "+" : label;
    const code = label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
    const url = code ? s.emojiUrls[label] : undefined;
    const emoji = code && url ? { shortcode: code, url } : undefined;
    runAction(async () => {
      if (mine) await unreact(event);
      await reactTo(event, content, emoji);
    }, `${glyphLabel(label)} を送りました`);
  };

  return (
    <View className="flex-row flex-wrap gap-[6px]">
      {list.map(([label, n]) => {
        const isMine = mine === label;
        return (
          <Pressable
            key={label}
            accessibilityRole="button"
            accessibilityLabel={`${label} ${n}件${isMine ? "、自分も反応済み。押すと取り消し" : "。押すと同じ絵文字で反応"}`}
            onPress={() => press(label)}
            hitSlop={4}
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            className={`h-[30px] flex-row items-center gap-[4px] rounded-[15px] rounded-bl-[6px] pl-[7px] pr-[10px] ${isMine ? "bg-accent" : "bg-chip"}`}
          >
            <ReactionGlyph label={glyphLabel(label)} url={s.emojiUrls[label]} size={18} />
            <Txt tone={isMine ? "panel" : "sub"} className="text-[13px] font-bold">
              {n}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** 返信・リポスト・リアクション（＋）・Zap と、その他のメニュー。読み取り専用のときは数だけ */
export function NoteActions({ event, name }: { event: NDKEvent; name: string }) {
  const s = useNoteStats(event.id);
  const canSign = useCanSign();
  const quick = usePrefs((p) => p.quickReaction);
  // ❤️ 以外を送った・送るときは、ハートの代わりにその絵文字・スタンプを出す
  const shown = s.likedByMe ? reactionLabel(s.myReaction ?? "+") : quick.label === "+" ? null : quick.label;
  const likeGlyph =
    shown && shown !== "♥" ? (
      <View style={{ opacity: s.likedByMe ? 1 : 0.55 }}>
        <ReactionGlyph label={shown} url={s.likedByMe ? s.emojiUrls[shown] : quick.url} size={17} />
      </View>
    ) : undefined;

  return (
    // 幅いっぱいに均等に並べる（スレッドの字下げで狭くなっても、右端の「⋯」がはみ出さない）
    <View className="flex-row items-center justify-between" style={{ maxWidth: 460 }}>
      <Action
        icon="reply"
        count={s.replies ? String(s.replies) : undefined}
        tone="sub"
        a11y={`返信 ${s.replies}件。返信する`}
        onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: event.id } }) : explainReadonly}
      />
      <Action
        icon="repost"
        count={s.reposts ? String(s.reposts) : undefined}
        tone={s.repostedByMe ? "accent" : "sub"}
        a11y={`リポスト ${s.reposts}件${s.repostedByMe ? "、リポスト済み" : ""}`}
        onPress={canSign ? () => openRepostMenu(event) : explainReadonly}
      />
      <Action
        icon={s.likedByMe ? "heart-filled" : "heart"}
        glyph={likeGlyph}
        bump={s.likedByMe}
        tone={s.likedByMe ? "accent" : "sub"}
        a11y={s.likedByMe ? `いいね ${s.likes}件、いいね済み。押すと取り消し` : `いいね ${s.likes}件。押すといいね、長押しで絵文字を選ぶ`}
        onPress={canSign ? () => toggleQuickReaction(event) : explainReadonly}
        onLongPress={canSign ? () => openReactionPicker(event) : undefined}
      />
      <Action
        icon="smile"
        tone="sub"
        a11y="絵文字・のろしスタンプでリアクション"
        onPress={canSign ? () => openReactionPicker(event) : explainReadonly}
      />
      <Action
        icon={s.zappedByMe ? "zap-filled" : "zap"}
        count={s.zapSats ? formatNumber(s.zapSats) : undefined}
        tone={s.zappedByMe || s.zapSats > 0 ? "accent" : "sub"}
        a11y={`Zap ${s.zapSats} sats。長押しで既定の金額をすぐ送る`}
        onPress={canSign ? () => router.push({ pathname: "/zap", params: { event: event.id } }) : explainReadonly}
        onLongPress={canSign ? () => quickZap(event) : undefined}
      />
      <Action icon="more" tone="sub" a11y="その他の操作" onPress={() => openNoteMenu(event, name)} />
    </View>
  );
}

/** 盛り上がっている投稿（のろし中）：3 時間以内に 10 以上の反応（リアクション・リポスト・返信） */
const HOT_WINDOW = 3 * 3600;
const HOT_MIN = 10;
export function useHot(event: NDKEvent): { hot: boolean; count: number } {
  const s = useNoteStats(event.id);
  const now = useNow();
  const count = s.likes + s.reposts + s.replies;
  const age = now - (event.created_at ?? 0);
  return { hot: count >= HOT_MIN && age <= HOT_WINDOW, count };
}

/** のろし中の印（炎と、右上へ立ちのぼるけむり） */
function Smoke() {
  return (
    <View pointerEvents="none" className="h-[24px] w-[34px]">
      <View className="absolute bottom-[2px] left-[2px]">
        <Icon name="flame" size={16} tone="accent" />
      </View>
      <View className="absolute left-[15px] top-[9px] h-[7px] w-[7px] rounded-full bg-sub" style={{ opacity: 0.35 }} />
      <View className="absolute left-[20px] top-[3px] h-[9px] w-[9px] rounded-full bg-sub" style={{ opacity: 0.25 }} />
      <View className="absolute left-[25px] top-[-4px] h-[11px] w-[11px] rounded-full bg-sub" style={{ opacity: 0.16 }} />
    </View>
  );
}

/** スレッドの主役の投稿だけに出す：正確な日時と、リポストされていればのろしの広がりへの入り口 */
function FocusMeta({ event }: { event: NDKEvent }) {
  const { reposts } = useNoteStats(event.id);
  return (
    <View className="flex-row items-center gap-[10px]">
      <Txt tone="sub" className="text-[12px]">
        {fullTime(event.created_at)}
      </Txt>
      {reposts > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`のろしが ${reposts} 人に継がれました。広がりを見る`}
          onPress={() => router.push(`/spread/${event.id}`)}
          hitSlop={6}
          className="ml-auto flex-row items-center gap-[3px]"
        >
          <Icon name="flame" size={14} tone="accent" />
          <Txt tone="accent" className="text-[12px] font-bold">
            {reposts} 人が継いだ
          </Txt>
          <Icon name="chevron-right" size={14} tone="accent" />
        </Pressable>
      ) : null}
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

/** 本文。声ののろし（NIP-A0）なら再生の部品、それ以外は文・画像など */
function Body({ event, focus }: { event: NDKEvent; focus?: boolean }) {
  const voice = useMemo(() => readVoice(event), [event]);
  if (voice) return <VoicePlayer key={event.id} id={event.id} voice={voice} />;
  return focus ? (
    <NoteContent key={event.id} event={event} selectable size="lg" />
  ) : (
    // 一覧の行は使い回されるので、投稿ごとに作り直す（閲覧注意を開いた状態などを持ち越さない）
    <NoteContent key={event.id} event={event} collapse />
  );
}

/** 投票（NIP-88）の投稿なら、選択肢と結果 */
function PollOf({ event }: { event: NDKEvent }) {
  const poll = useMemo(() => readPoll(event), [event]);
  return poll ? <PollCard key={event.id} event={event} poll={poll} /> : null;
}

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
        <Body event={event} focus />
        <PollOf event={event} />
        <Reactions event={event} max={40} />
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
        <Body event={event} />
        <PollOf event={event} />
        {showStats ? (
          <View className="gap-[8px] pt-[3px]">
            <Reactions event={event} />
            <NoteActions event={event} name={name} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

function ChainName({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${displayName(profile, pubkey)} のプロフィール`}
      onPress={() => router.push(`/user/${pubkey}`)}
      hitSlop={6}
      className="shrink flex-row items-center gap-[3px]"
    >
      <Avatar pubkey={pubkey} size={18} />
      <Txt className="shrink text-[12px] font-bold" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
    </Pressable>
  );
}

/** リポスト（のろしを継ぐ）：誰から誰へ伝わってきたかを、古い順に「A → B → C」で見せる */
function RepostHeader({ reposters, createdAt, targetId }: { reposters: string[]; createdAt?: number; targetId?: string }) {
  const now = useNow();
  const chain = [...reposters].reverse();
  const shown = chain.slice(-3);
  const rest = chain.length - shown.length;
  return (
    <View className="flex-row items-center gap-[5px] pl-[6px]">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="のろしの広がりを見る"
        disabled={!targetId}
        onPress={() => router.push(`/spread/${targetId}`)}
        hitSlop={6}
        className="flex-row items-center gap-[5px]"
      >
        <Icon name="repost" size={14} tone="sub" />
        <Txt tone="sub" className="text-[12px]">
          のろしを継いだ
        </Txt>
      </Pressable>
      {rest > 0 ? (
        <Txt tone="sub" className="text-[12px]">
          ほか{rest}人 →
        </Txt>
      ) : null}
      {shown.map((p, i) => (
        <View key={p} className="shrink flex-row items-center gap-[5px]">
          {i > 0 ? (
            <Txt tone="accent" className="text-[12px] font-bold">
              →
            </Txt>
          ) : null}
          <ChainName pubkey={p} />
        </View>
      ))}
      <Txt tone="sub" className="ml-auto shrink-0 pl-[4px] text-[12px]">
        {relativeTime(createdAt, now)}
      </Txt>
    </View>
  );
}

/** ダブルタップ：押したところから狼煙を上げていいね（いいね済みなら狼煙だけ。取り消さない） */
function likeByDoubleTap(event: NDKEvent, x: number, y: number) {
  if (!ndk.signer) return explainReadonly();
  puff(x, y);
  if (!useStatsStore.getState().byId[event.id]?.likedByMe) toggleQuickReaction(event);
}

/** スワイプとダブルタップを使うか（パソコンの広い画面ではマウスなので使わない） */
function useGestures() {
  const swipe = usePrefs((p) => p.swipeActions);
  const double = usePrefs((p) => p.doubleTapLike);
  const canSign = useCanSign();
  const { wide } = useWide();
  return { swipe: swipe && !wide, double: double && canSign };
}

/** 右へスワイプで返信、左へスワイプでいいね（いいね済みなら取り消し） */
function NoteSwipe({ event, enabled, children }: { event: NDKEvent; enabled: boolean; children: ReactNode }) {
  const liked = useNoteStats(event.id).likedByMe;
  const canSign = useCanSign();
  return (
    <SwipeRow
      enabled={enabled}
      right={{
        icon: "reply",
        label: "返信",
        onCommit: canSign ? () => router.push({ pathname: "/compose", params: { reply: event.id } }) : explainReadonly,
      }}
      left={{
        icon: liked ? "heart" : "heart-filled",
        label: liked ? "取り消す" : "いいね",
        onCommit: canSign ? () => toggleQuickReaction(event) : explainReadonly,
      }}
    >
      {children}
    </SwipeRow>
  );
}

/** リポストの中の投稿。タップでスレッド、長押しでその投稿のメニュー、スワイプ・ダブルタップも中の投稿に */
function InnerNote({ event }: { event: NDKEvent }) {
  const profile = useProfileValue(event.pubkey);
  const g = useGestures();
  const onPress = useTapOrDouble(
    () => router.push(`/thread/${event.id}`),
    g.double ? (x, y) => likeByDoubleTap(event, x, y) : null,
  );
  return (
    <NoteSwipe event={event} enabled={g.swipe}>
      <Pressable onPress={onPress} onLongPress={() => openNoteMenu(event, displayName(profile, event.pubkey))} delayLongPress={350}>
        <NoteBody event={event} />
      </Pressable>
    </NoteSwipe>
  );
}

function RepostedNote({ repost, reposters }: { repost: NDKEvent; reposters: string[] }) {
  // リポストの中身は content の JSON。入っていなければ e タグから取りに行く
  const embedded = useMemo(() => {
    try {
      const raw = JSON.parse(repost.content);
      if (raw?.id && raw?.pubkey && raw?.kind === NDKKind.Text) {
        // 中身はリポストした人が書いたものなので、id と署名を確かめてから「元の人の投稿」として出す
        const check = new NDKEvent(undefined, raw);
        if (check.id === check.getEventHash() && check.verifySignature(false) === true) return new NDKEvent(ndk, raw);
        return null;
      }
    } catch {
      // 空のこともある
    }
    return null;
  }, [repost]);
  // 中身が入っていなければ e タグから取りに行く（リレーの手がかりと作者があれば使う）
  const eTag = repost.tags.find((t) => t[0] === "e" && t[1]);
  const targetRef = eTag
    ? eTag[2] || eTag[4]
      ? nip19.neventEncode({ id: eTag[1], relays: eTag[2] ? [eTag[2]] : [], author: eTag[4] || repost.tagValue("p") })
      : eTag[1]
    : undefined;
  const fetched = useFetchEvent(embedded || !targetRef ? false : targetRef);
  const inner = embedded ?? fetched;
  const me = useAccount((s) => s.pubkey);

  useEffect(() => {
    if (inner) watchStats([inner.id], me);
  }, [inner, me]);

  return (
    <View className="gap-[6px]">
      <RepostHeader
        reposters={reposters.length > 0 ? reposters : [repost.pubkey]}
        createdAt={repost.created_at}
        targetId={eTag?.[1]}
      />
      {inner ? (
        <InnerNote event={inner} />
      ) : (
        <Txt tone="sub" className="text-[12px]">
          {inner === null ? "元の投稿が見つかりません" : "読み込み中…"}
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
  /** キーボード（J / K）で選んでいる行 */
  selected?: boolean;
  /** スレッドで、アイコンどうしを線でつなぐ（up：上の投稿から、down：下の投稿へ） */
  link?: { up?: boolean; down?: boolean };
};

/** スレッドのつながりの線（アイコンの真ん中を縦に通る）。行の上下の余白とアイコンのあいだに引く */
function ThreadLink({ up, down, focus }: { up?: boolean; down?: boolean; focus?: boolean }) {
  const { colors } = useTheme();
  const size = focus ? 48 : AVATAR;
  const x = 14 + size / 2 - 1;
  const line = { position: "absolute" as const, left: x, width: 2, borderRadius: 1, backgroundColor: colors.line };
  return (
    <>
      {up ? <View pointerEvents="none" style={[line, { top: 0, height: 10 }]} /> : null}
      {down ? <View pointerEvents="none" style={[line, { top: 12 + size + 4, bottom: 0 }]} /> : null}
    </>
  );
}

const isRepost = (e: NDKEvent) => e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost;

/** タイムラインの 1 行（投稿またはリポスト）。タップでスレッド、長押しでメニュー */
export const NoteRow = memo(
  function NoteRow({ event, highlight, reposters, hideReplyContext, focus, selected, link }: RowProps) {
    const repost = isRepost(event);
    const profile = useProfileValue(event.pubkey);
    const { colors } = useTheme();
    const now = useNow();
    const { hot, count } = useHot(event);
    // 行そのものが押せる（スレッドを開く）ときは、スクリーンリーダーに「誰の・いつの投稿」かを伝える
    const pressable = !repost && !focus;
    const showHot = hot && !repost && !focus && !link;
    // パソコンではマウスを乗せた行をうすく塗る
    const [hovered, setHovered] = useState(false);
    const hoverable = Platform.OS === "web" && !selected && !highlight && !focus;
    const g = useGestures();
    const onPress = useTapOrDouble(
      () => router.push(`/thread/${event.id}`),
      g.double ? (x, y) => likeByDoubleTap(event, x, y) : null,
    );
    const row = (
      <Pressable
        onHoverIn={hoverable ? () => setHovered(true) : undefined}
        onHoverOut={hoverable ? () => setHovered(false) : undefined}
        onPress={repost || focus ? undefined : onPress}
        onLongPress={repost ? undefined : () => openNoteMenu(event, displayName(profile, event.pubkey))}
        delayLongPress={350}
        className={`px-[14px] py-[12px] ${selected ? "bg-soft" : highlight ? "bg-chip" : ""}`}
        style={({ pressed }) => [
          // 押しているあいだは、行をふわっと淡く塗る
          pressed && !focus && !repost ? { backgroundColor: colors.chip } : null,
          showHot
            ? {
                borderLeftWidth: 3,
                borderLeftColor: colors.accent,
                experimental_backgroundImage: `linear-gradient(90deg, ${colors.soft}, transparent 65%)`,
              }
            : null,
          hoverable && hovered ? { backgroundColor: colors.chip } : null,
        ]}
        accessibilityRole={pressable ? "button" : undefined}
        accessibilityLabel={pressable ? `${displayName(profile, event.pubkey)} の投稿、${relativeTime(event.created_at, now)}` : undefined}
        accessibilityHint={focus ? undefined : g.double ? "タップでスレッド、ダブルタップでいいね、長押しでメニュー" : "タップでスレッドを開きます。長押しでメニュー"}
      >
        {link ? <ThreadLink up={link.up} down={link.down} focus={focus} /> : null}
        {showHot ? (
          <View className="mb-[6px] flex-row items-center gap-[6px]" style={{ paddingLeft: AVATAR + GUTTER }}>
            <View className="rounded-full bg-soft px-[9px] py-[2px]">
              <Txt tone="accent" className="text-[11.5px] font-bold">
                のろし中 · {count} 件の反応
              </Txt>
            </View>
            <Smoke />
          </View>
        ) : null}
        {repost ? (
          <RepostedNote repost={event} reposters={reposters ?? []} />
        ) : (
          <NoteBody event={event} hideReplyContext={hideReplyContext} focus={focus} />
        )}
      </Pressable>
    );
    // リポストの行は中の投稿（InnerNote）がスワイプを受け取る。スレッドの主役は文字を選べるようにスワイプしない
    if (repost || focus) return row;
    return (
      <NoteSwipe event={event} enabled={g.swipe}>
        {row}
      </NoteSwipe>
    );
  },
  (a, b) =>
    a.event === b.event &&
    a.highlight === b.highlight &&
    a.hideReplyContext === b.hideReplyContext &&
    a.focus === b.focus &&
    a.selected === b.selected &&
    a.link?.up === b.link?.up &&
    a.link?.down === b.link?.down &&
    (a.reposters ?? []).join() === (b.reposters ?? []).join(),
);
