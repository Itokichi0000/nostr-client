import { NDKEvent, NDKKind, getReplyTag, nip19 } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";

import { useNow } from "@/lib/clock";
import { usePrefs } from "@/lib/prefs";
import { displayName, formatNumber, fullTime, relativeTime, shortNpub } from "@/lib/format";
import { countRender } from "@/nostr/diagnostics";
import { unreact, reactTo } from "@/nostr/actions";
import { useAccount, useCanSign } from "@/nostr/account";
import { remember, useFetchEvent } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { useNip05 } from "@/nostr/nip05";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { reactionLabel, useNoteStats, useStatsStore, watchStats } from "@/nostr/stats";
import { stampByShortcode } from "@/nostr/stamps";
import { Avatar } from "../Avatar";
import { Bump, Burst } from "../motion";
import { justReacted } from "@/lib/reactionFx";
import { Icon, type IconName } from "../icons/Icon";
import { Txt } from "../Txt";
import { NoteContent } from "./NoteContent";
import { NoteExtras } from "./NoteExtras";
import { explainReadonly, openNoteMenu, openReactionPicker, openRepostMenu, quickZap, runAction, toggleQuickReaction } from "./noteMenu";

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

/**
 * 名前の下に出す呼び名：確かめられた NIP-05 があればそれ（_@ は省く）、なければ短い npub。
 * 確かめていない NIP-05 は出さない（だれでも「jack@cash.app」と書けるので、本人と見分けがつかなくなる）
 */
export function useHandle(profile: Record<string, unknown> | undefined | null, pubkey: string): string {
  const nip05 = typeof profile?.nip05 === "string" ? profile.nip05.trim() : "";
  const ok = useNip05(pubkey, nip05 || undefined);
  return nip05 && ok === true ? nip05.replace(/^_@/, "") : shortNpub(pubkey);
}

/**
 * 一覧の行の名前・呼び名・時刻（アイコンは左の列に出す）。呼び名は確かめられた NIP-05 だけを ✓ つきで出す
 * （短い npub は一覧では読めず、見た目をうるさくするだけなので出さない。プロフィールとスレッドの主役には出す）
 */
function NameLine({ pubkey, createdAt }: { pubkey: string; createdAt?: number }) {
  const profile = useProfileValue(pubkey);
  const nip05 = typeof profile?.nip05 === "string" ? profile.nip05.trim() : "";
  const ok = useNip05(pubkey, nip05 || undefined);
  const now = useNow();
  return (
    <View className="flex-row items-center gap-[5px]">
      <Txt
        className="shrink text-[15px] font-bold"
        numberOfLines={1}
        onPress={() => router.push(`/user/${pubkey}`)}
        accessibilityRole="link"
      >
        {displayName(profile, pubkey)}
      </Txt>
      {nip05 && ok === true ? (
        <View className="shrink flex-row items-center gap-[2px]" style={{ minWidth: 0 }}>
          <Icon name="check" size={12} tone="accent" weight={2.8} />
          <Txt tone="sub" className="shrink text-[12px]" numberOfLines={1}>
            {nip05.replace(/^_@/, "")}
          </Txt>
        </View>
      ) : null}
      <Txt tone="sub" className="ml-auto shrink-0 pl-[6px] text-[12px]" accessibilityLabel={fullTime(createdAt)}>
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
  const handle = useHandle(profile, pubkey);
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
          {handle}
        </Txt>
      </View>
    </View>
  );
}

/** 左の列の幅（アイコン 44 ＋ すき間 10）。リポストの見出しなどをそろえるのに使う */
const AVATAR = 44;
const GUTTER = 10;

/** 「〇〇 への返信」の札。押すと返信先の投稿を開く */
function ReplyContext({ event }: { event: NDKEvent }) {
  const tag = getReplyTag(event);
  // 返信先の人：e タグに作者が書いてあればそれ、なければ最後の p タグ（返信先の作者は最後に付けるのがふつう）
  const others = event.tags.filter((t) => t[0] === "p" && t[1] && t[1] !== event.pubkey).map((t) => t[1]);
  const pTag = (tag?.[4] && tag[4] !== event.pubkey ? tag[4] : undefined) ?? others.at(-1);
  const profile = useProfileValue(pTag);
  if (!tag) return null;
  const parent = tag[0] === "e" && /^[0-9a-f]{64}$/.test(tag[1] ?? "") ? tag[1] : undefined;
  return (
    <View className="flex-row">
      <Pressable
        accessibilityRole={parent ? "link" : undefined}
        accessibilityLabel={pTag ? `${displayName(profile, pTag)} への返信${parent ? "。返信先の投稿を開く" : ""}` : "返信"}
        disabled={!parent}
        onPress={() => parent && router.push(`/thread/${parent}`)}
        hitSlop={6}
        className="max-w-full flex-row items-center gap-[4px] rounded-full bg-chip px-[8px] py-[2px]"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <Icon name="corner-left" size={12} tone="sub" weight={2.2} />
        {pTag ? <Avatar pubkey={pTag} size={14} /> : null}
        <Txt tone="sub" className="shrink text-[11.5px]" numberOfLines={1}>
          {pTag ? (
            <>
              <Txt tone="fg" className="text-[11.5px] font-bold">
                {displayName(profile, pTag)}
              </Txt>{" "}
              への返信
            </>
          ) : (
            "返信"
          )}
        </Txt>
      </Pressable>
    </View>
  );
}

/** 投稿の下の操作の色（押したとき・済んだとき）。返信は空、リポストは緑、リアクションは赤、Zap はビットコインの橙 */
const ACTION_COLORS = { reply: "#2f8cf0", repost: "#17b26a", react: "#ff5268", zap: "#f7931a" } as const;

function Action({
  icon,
  glyph,
  bump = false,
  count,
  color,
  active = false,
  onPress,
  onLongPress,
  a11y,
  grow = true,
}: {
  icon: IconName;
  /** アイコンの代わりに出すもの（自分が送ったスタンプなど） */
  glyph?: ReactNode;
  /** true になった瞬間に弾む */
  bump?: boolean;
  count?: string;
  /** 押したとき・済んだときの色（なければアクセントの色） */
  color?: string;
  /** 自分が済ませた（リポスト済み・Zap 済みなど） */
  active?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  a11y: string;
  /** 横に均等に広がる（「⋯」は広がらない） */
  grow?: boolean;
}) {
  const { colors } = useTheme();
  const tint = color ?? colors.accent;
  // パソコンではマウスを乗せたときにも、丸く色を付ける
  const [hover, setHover] = useState(false);
  return (
    <View style={grow ? { flex: 1, alignItems: "flex-start" } : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a11y}
        disabled={!onPress && !onLongPress}
        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        onPress={onPress}
        onLongPress={onLongPress}
        onHoverIn={Platform.OS === "web" ? () => setHover(true) : undefined}
        onHoverOut={Platform.OS === "web" ? () => setHover(false) : undefined}
        delayLongPress={300}
        className="flex-row items-center"
      >
        {({ pressed }) => {
          const lit = pressed || hover;
          const c = lit || active ? tint : colors.sub;
          return (
            <>
              <View
                className="h-[32px] min-w-[32px] items-center justify-center rounded-full px-[6px]"
                style={{ marginLeft: -7, backgroundColor: lit ? withAlpha(tint, 0.13) : "transparent" }}
              >
                <Bump on={bump}>{glyph ?? <Icon name={icon} size={18} color={c} weight={active ? 2.3 : 1.9} />}</Bump>
              </View>
              {count ? (
                <Txt className="text-[12.5px] font-bold" style={{ color: c, marginLeft: -3 }}>
                  {count}
                </Txt>
              ) : null}
            </>
          );
        }}
      </Pressable>
    </View>
  );
}

/** ♥（content が + のいいね）は絵文字のハートで出す */
const glyphLabel = (label: string) => (label === "♥" ? "❤️" : label);

/**
 * 押されたリアクションのボタン（Misskey と同じ）。大きな絵文字と数を、数の多い順に並べる。自分が押したものはアクセントの色の枠。
 * 押すと同じ絵文字で自分も反応する（もう一度押すと取り消し、別の絵文字を押すと付け替え）。自分が押した瞬間に弾む
 */
export function Reactions({ event, max = 8 }: { event: NDKEvent; max?: number }) {
  countRender("Reactions");
  const s = useNoteStats(event.id);
  const { colors } = useTheme();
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
    <View className="flex-row flex-wrap gap-[5px]">
      {list.map(([label, n]) => {
        const isMine = mine === label;
        const image = /^:[a-zA-Z0-9_+-]+:$/.test(label);
        return (
          <Pressable
            key={label}
            accessibilityRole="button"
            accessibilityLabel={`${label} ${n}件${isMine ? "、自分も反応済み。押すと取り消し" : "。押すと同じ絵文字で反応"}`}
            onPress={() => press(label)}
            hitSlop={3}
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            className={`h-[40px] flex-row items-center gap-[5px] rounded-[8px] border-[1.5px] px-[6px] ${isMine ? "border-accent bg-soft" : "border-line bg-panel"}`}
          >
            <Burst play={isMine} fresh={isMine && justReacted(event.id)} color={colors.accent}>
              <ReactionGlyph label={glyphLabel(label)} url={s.emojiUrls[label]} size={image ? 30 : 22} />
            </Burst>
            <Txt tone={isMine ? "accent" : "sub"} className="text-[13px] font-bold">
              {n}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * 返信・リポスト・＋（リアクション）・Zap と、その他のメニュー（Misskey と同じ並びに ⚡ を足したもの）。
 * ＋ は押すと絵文字・スタンプを選ぶ。長押しで「よく使う」の先頭（設定で選んだもの）をすぐ送る。
 * リアクション済みなら、自分のリアクションと − を出し、押すと取り消す。読み取り専用のときは数だけ
 */
export function NoteActions({ event, name }: { event: NDKEvent; name: string }) {
  countRender("NoteActions");
  const s = useNoteStats(event.id);
  const canSign = useCanSign();
  const quick = usePrefs((p) => p.quickReaction);
  const oneTap = usePrefs((p) => p.oneTapZap);
  const mine = s.likedByMe ? reactionLabel(s.myReaction ?? "+") : null;
  const quickShown = quick.label === "+" ? "❤️" : quick.label;
  const reactGlyph = mine ? (
    <View className="flex-row items-center gap-[2px]">
      <ReactionGlyph label={glyphLabel(mine)} url={s.emojiUrls[mine]} size={15} />
      <Icon name="minus" size={14} color={ACTION_COLORS.react} weight={2.4} />
    </View>
  ) : undefined;

  // 返信・リポスト・＋・⚡ は横に均等に広げ、「⋯」は右端に（狭い iPhone のスレッドの返信でもはみ出さない）
  return (
    <View className="flex-row items-center" style={{ maxWidth: 520 }}>
      <Action
        icon="reply"
        count={s.replies ? String(s.replies) : undefined}
        color={ACTION_COLORS.reply}
        a11y={`返信 ${s.replies}件。返信する`}
        onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: event.id } }) : explainReadonly}
      />
      <Action
        icon="repost"
        count={s.reposts ? String(s.reposts) : undefined}
        color={ACTION_COLORS.repost}
        active={s.repostedByMe}
        a11y={`リポスト ${s.reposts}件${s.repostedByMe ? "、リポスト済み" : ""}`}
        onPress={canSign ? () => openRepostMenu(event) : explainReadonly}
      />
      <Action
        icon="plus"
        glyph={reactGlyph}
        bump={s.likedByMe}
        count={s.likes ? String(s.likes) : undefined}
        color={ACTION_COLORS.react}
        active={s.likedByMe}
        a11y={
          mine
            ? `リアクション ${s.likes}件、${glyphLabel(mine)} でリアクション済み。押すと取り消し`
            : `リアクション ${s.likes}件。押すと絵文字・スタンプを選ぶ、長押しで ${quickShown} をすぐ送る`
        }
        onPress={canSign ? () => (mine ? toggleQuickReaction(event) : openReactionPicker(event)) : explainReadonly}
        onLongPress={canSign && !mine ? () => toggleQuickReaction(event) : undefined}
      />
      <Action
        icon={s.zappedByMe ? "zap-filled" : "zap"}
        count={s.zapSats ? formatNumber(s.zapSats) : undefined}
        color={ACTION_COLORS.zap}
        active={s.zappedByMe || s.zapSats > 0}
        a11y={oneTap ? `Zap ${s.zapSats} sats。押すと既定の金額をすぐ送る（長押しで金額を選ぶ）` : `Zap ${s.zapSats} sats。長押しで既定の金額をすぐ送る`}
        onPress={canSign ? () => (oneTap ? quickZap(event) : router.push({ pathname: "/zap", params: { event: event.id } })) : explainReadonly}
        onLongPress={canSign ? () => (oneTap ? router.push({ pathname: "/zap", params: { event: event.id } }) : quickZap(event)) : undefined}
      />
      <Action icon="more" a11y="その他の操作" grow={false} onPress={() => openNoteMenu(event, name)} />
    </View>
  );
}

/** 盛り上がっている投稿（のろし中）：3 時間以内に 10 以上の反応（リアクション・リポスト・返信） */
const HOT_WINDOW = 3 * 3600;
const HOT_MIN = 10;
/**
 * のろし中かどうか（true / false だけ）。反応が届くたびに行全体を描き直さないよう、数ではなく結果だけを見る
 * （反応の多い日本語圏のリレーでは、見えている行が 1 秒に何度も描き直されていた）
 */
export function useHot(event: NDKEvent): boolean {
  const now = useNow();
  const young = now - (event.created_at ?? 0) <= HOT_WINDOW;
  return useStatsStore((st) => {
    const s = st.byId[event.id];
    return young && !!s && s.likes + s.reposts + s.replies >= HOT_MIN;
  });
}

/** 「のろし中 · N 件の反応」の数（ここだけが反応のたびに描き直される） */
function HotCount({ id }: { id: string }) {
  const s = useNoteStats(id);
  return <>{s.likes + s.reposts + s.replies}</>;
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
      <Txt tone="sub" className="text-[12.5px]">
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

/** スレッドの主役の数の行（返信・リポスト・リアクション・sats）。ないものは出さない */
function FocusStats({ event }: { event: NDKEvent }) {
  const s = useNoteStats(event.id);
  const items = [
    { n: s.replies, label: "返信" },
    { n: s.reposts, label: "リポスト" },
    { n: s.likes, label: "リアクション" },
    { n: s.zapSats, label: "sats" },
  ].filter((x) => x.n > 0);
  if (items.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-x-[14px] gap-y-[4px] border-t border-line pt-[10px]">
      {items.map((x) => (
        <Txt key={x.label} tone="sub" className="text-[13px]">
          <Txt className="text-[13px] font-bold">{formatNumber(x.n)}</Txt> {x.label}
        </Txt>
      ))}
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
        <NoteExtras event={event} />
        <Reactions event={event} max={40} />
        <FocusMeta event={event} />
        <FocusStats event={event} />
        {showStats ? (
          <View className="border-y border-line py-[4px]">
            <NoteActions event={event} name={name} />
          </View>
        ) : null}
      </View>
    );
  }

  // 左にアイコン、右に名前・本文・操作の 2 列
  return (
    <View className="flex-row" style={{ gap: GUTTER }}>
      <AvatarLink pubkey={event.pubkey} size={AVATAR} />
      <View className="flex-1 gap-[4px]" style={{ minWidth: 0 }}>
        <NameLine pubkey={event.pubkey} createdAt={event.created_at} />
        {hideReplyContext ? null : <ReplyContext event={event} />}
        {/* 一覧の行は使い回されるので、投稿ごとに作り直す（閲覧注意を開いた状態などを持ち越さない） */}
        <NoteContent key={event.id} event={event} collapse />
        <NoteExtras event={event} />
        {showStats ? (
          <View className="gap-[6px] pt-[2px]">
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
        <Icon name="repost" size={14} tone="accent" weight={2.4} />
        <Txt tone="accent" className="text-[12px] font-bold">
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

/**
 * リポストの中身の署名を確かめた結果（id ごと）。一覧は行を使い回すので、スクロールのたびに
 * 同じ中身をその場で確かめ直して（重い計算）引っかかっていた。数が増えすぎないよう古いものから捨てる
 */
const innerVerified = new Map<string, boolean>();
function verifyInner(check: NDKEvent): boolean {
  const known = innerVerified.get(check.id);
  if (known !== undefined) return known;
  const ok = check.id === check.getEventHash() && check.verifySignature(false) === true;
  innerVerified.set(check.id, ok);
  if (innerVerified.size > 1000) innerVerified.delete(innerVerified.keys().next().value as string);
  return ok;
}

function RepostedNote({ repost, reposters }: { repost: NDKEvent; reposters: string[] }) {
  // リポストの中身は content の JSON。入っていなければ e タグから取りに行く
  const embedded = useMemo(() => {
    try {
      const raw = JSON.parse(repost.content);
      if (raw?.id && raw?.pubkey && raw?.kind === NDKKind.Text) {
        // 中身はリポストした人が書いたものなので、id と署名を確かめてから「元の人の投稿」として出す
        const check = new NDKEvent(undefined, raw);
        if (verifyInner(check)) return new NDKEvent(ndk, raw);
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
};

const isRepost = (e: NDKEvent) => e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost;

/** タイムラインの 1 行（投稿またはリポスト）。タップでスレッド、長押しでメニュー */
export const NoteRow = memo(
  function NoteRow({ event, highlight, reposters, hideReplyContext, focus, selected }: RowProps) {
    countRender("NoteRow");
    const repost = isRepost(event);
    const profile = useProfileValue(event.pubkey);
    const { colors } = useTheme();
    const now = useNow();
    const hot = useHot(event);
    // 行そのものが押せる（スレッドを開く）ときは、スクリーンリーダーに「誰の・いつの投稿」かを伝える
    const pressable = !repost && !focus;
    const showHot = hot && !repost && !focus;
    // パソコンではマウスを乗せた行をうすく塗る
    const [hovered, setHovered] = useState(false);
    const hoverable = Platform.OS === "web" && !selected && !highlight && !focus;
    return (
      <Pressable
        onHoverIn={hoverable ? () => setHovered(true) : undefined}
        onHoverOut={hoverable ? () => setHovered(false) : undefined}
        onPress={repost || focus ? undefined : () => router.push(`/thread/${event.id}`)}
        onLongPress={repost ? undefined : () => openNoteMenu(event, displayName(profile, event.pubkey))}
        delayLongPress={350}
        className={`px-[16px] pb-[8px] pt-[13px] ${selected ? "bg-soft" : highlight ? "bg-chip" : ""}`}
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
        accessibilityHint={focus ? undefined : "タップでスレッドを開きます。長押しでメニュー"}
      >
        {showHot ? (
          <View className="mb-[6px] flex-row items-center gap-[6px]" style={{ paddingLeft: AVATAR + GUTTER }}>
            <View className="rounded-full bg-soft px-[9px] py-[2px]">
              <Txt tone="accent" className="text-[11.5px] font-bold">
                のろし中 · <HotCount id={event.id} /> 件の反応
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
  },
  (a, b) =>
    a.event === b.event &&
    a.highlight === b.highlight &&
    a.hideReplyContext === b.hideReplyContext &&
    a.focus === b.focus &&
    a.selected === b.selected &&
    (a.reposters ?? []).join() === (b.reposters ?? []).join(),
);
