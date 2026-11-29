import { NDKEvent, NDKKind, getReplyTag } from "@nostr-dev-kit/ndk";
import { isHex64, safeNevent } from "@/lib/nip19Safe";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";

import { usePrefs } from "@/lib/prefs";
import { feedback } from "@/lib/feedback";
import { compactNumber, displayName, formatNumber, fullTime, relativeTime, shortNpub } from "@/lib/format";
import { justReacted, markFailed, recentZap, useFailFx, useZapFx, type FailKind } from "@/lib/reactionFx";
import { countRender } from "@/nostr/diagnostics";
import { unreact, reactTo } from "@/nostr/actions";
import { useAccount, useCanSign } from "@/nostr/account";
import { remember, useFetchEvent } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { useNip05 } from "@/nostr/nip05";
import { useTheme } from "@/theme/ThemeProvider";
import { usePostLook } from "@/theme/usePostLook";
import { ACTION_COLORS, personColor, type ActionKind, type ActionStyleId, type PostLayoutId } from "@/theme/postLook";
import { myLabels, useNoteStats, wantReactionDetail, watchStats } from "@/nostr/stats";
import { useZapPending } from "@/nostr/wallet";
import { Avatar } from "../Avatar";
import { Icon, type IconName } from "../icons/Icon";
import { FxOnce, useRiseCount, type KickKind } from "../Flair";
import { MOTION, Pending, PressGlow, SquishView, usePressGlow, useSquish } from "../motion";
import { Txt } from "../Txt";
import { ActionFace, actionRowStyle } from "./ActionFace";
import { isHeartQuick } from "./quickReaction";
import { RepostHead } from "./RepostHeads";
import { Enter } from "../Enter";
import { glyphLabel, ReactionChips, ReactionGlyph, type ReactionItem } from "./ReactionChips";
import { NoteMain } from "./NoteMain";
import { NoteExtras } from "./NoteExtras";
import { MOCHI_RADIUS, useFramePress } from "./PostFrame";
import { useHeat } from "./hot";
import { ZapBubbles } from "./ZapBubbles";
import { BURN_LABELS, type BurnLevel } from "@/lib/play/reactMath";
import { withAlpha } from "@/theme/themes";
import { openReplyMenu, explainReadonly, openNoteMenu, openReactionPicker, openRepostMenu, quickZap, runAction, toggleQuickReaction } from "./noteMenu";
// ⚡ の長押し：金額の並びから選んですぐ送る（Amethyst・細かい動き（書く））
import { openQuickZapMenu } from "./quickZapMenu";
import { isCardKind } from "./RichKindCards";
import { LikeTarget } from "./likeTarget";
// 細かい動き：数の入れ替わり（行が別の投稿に使い回されたときは動かさない）・時刻を押すと正確な日時
import { RollingCount, RollScope } from "./RollingCount";
import { settledFor } from "./rollingDirection";
import { TimeStamp } from "./TimeStamp";
// パソコン：名前・アイコンにマウスを乗せると小さなプロフィールのカード
import { HoverCardAnchor } from "../hover/HoverCard";
import { isEnglish, t } from "@/i18n";
import { usePlay } from "@/lib/play/flags";
import { useCollab } from "@/nostr/collab";
import { collabInvitees } from "@/nostr/collabTags";
import { CollabFocusLine, CollabNames, CollabPending } from "./CollabNames";

export { ReactionGlyph } from "./ReactionChips";

/** いまの時刻（秒）。描き直しを呼ばない（useNow は 1 分ごとに描き直す） */
const nowSec = () => Math.floor(Date.now() / 1000);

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
function NameLine({ pubkey, createdAt, look, collab }: { pubkey: string; createdAt?: number; look: PostLayoutId; collab?: readonly string[] }) {
  const profile = useProfileValue(pubkey);
  const nip05 = typeof profile?.nip05 === "string" ? profile.nip05.trim() : "";
  const ok = useNip05(pubkey, nip05 || undefined);
  return (
    <View className="flex-row items-center gap-[5px]">
      {collab && collab.length > 0 ? (
        // 共同投稿：「A と B」（承認した人だけ。呼び名は出さない）
        <CollabNames author={pubkey} accepted={collab} />
      ) : (
      <HoverCardAnchor pubkey={pubkey} style={{ flexShrink: 1, minWidth: 0 }}>
        <Txt round className="shrink text-[15.5px]" numberOfLines={1} onPress={() => router.push(`/user/${pubkey}`)} accessibilityRole="link">
          {displayName(profile, pubkey)}
        </Txt>
      </HoverCardAnchor>
      )}
      {nip05 && ok === true && !collab?.length ? (
        <View className="shrink flex-row items-center gap-[2px]" style={{ minWidth: 0, maxWidth: look === "flat" ? 110 : 90 }}>
          <Icon name="check" size={12} tone="accent" weight={2.8} />
          <Txt tone="sub" className="shrink text-[12px]" numberOfLines={1}>
            {nip05.replace(/^_@/, "")}
          </Txt>
        </View>
      ) : null}
      {look === "flat" ? (
        // 飾りなし：時刻は名前のうしろに灰色の文字（X・Bluesky と同じ）。
        // 一覧の行ごとに並ぶので入れものを置かずに並べる（行のすき間 5 の分を「 · 」の右で戻す。縮めない）
        <>
          <Txt tone="sub" className="text-[13px]" style={DOT_STYLE}>
            {" · "}
          </Txt>
          <TimeStamp key={createdAt} at={createdAt} className="text-[13px]" />
        </>
      ) : (
        <View className="ml-auto shrink-0">
          <TimeStamp key={createdAt} at={createdAt} chip className="text-[12px] font-medium" />
        </View>
      )}
    </View>
  );
}

/** 飾りなしの名前の行の「 · 」：行のすき間（gap 5）の分を右で戻し、縮めない */
const DOT_STYLE = { marginRight: -5, flexShrink: 0 } as const;

/** アイコン（押すとプロフィール）。ring でまわりにその人の色の輪（もちもち） */
function AvatarLink({ pubkey, size, ring }: { pubkey: string; size: number; ring?: boolean }) {
  const profile = useProfileValue(pubkey);
  return (
    <HoverCardAnchor pubkey={pubkey}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={t("{name} のプロフィール", { name: displayName(profile, pubkey) })}
        onPress={() => router.push(`/user/${pubkey}`)}
        hitSlop={4}
      >
        {ring ? (
          <View style={{ borderRadius: 999, borderWidth: RING_W, borderColor: personColor(pubkey), padding: RING_GAP }}>
            <Avatar pubkey={pubkey} size={size - 2 * (RING_W + RING_GAP)} />
          </View>
        ) : (
          <Avatar pubkey={pubkey} size={size} />
        )}
      </Pressable>
    </HoverCardAnchor>
  );
}

/** もちもちのアイコンの輪の太さとすき間 */
const RING_W = 2.5;
const RING_GAP = 2;

/** スレッドの主役の投稿の見出し：大きめのアイコンと、名前・呼び名を 2 段で */
function FocusAuthor({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  const handle = useHandle(profile, pubkey);
  const layout = usePostLook().layout;
  return (
    <View className="flex-row items-center gap-[10px]">
      <AvatarLink pubkey={pubkey} size={54} ring={layout === "mochi"} />
      <View className="flex-1 gap-[2px]">
        <Txt
          round
          className="text-[17.5px]"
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

/** スレッドの主役：いっしょに書いた人（承認した人）と、自分の投稿なら承認待ち */
function FocusCollab({ event }: { event: NDKEvent }) {
  const { accepted, pending } = useCollab(event);
  if (accepted.length === 0 && pending.length === 0) return null;
  return (
    <View className="gap-[4px]">
      <CollabFocusLine accepted={accepted} />
      <CollabPending author={event.pubkey} pending={pending} />
    </View>
  );
}

/** もちもちのアイコン（輪を含む大きさ） */
const MOCHI_AVATAR = 50;
/** 一覧の行のアイコンの大きさ（並べ方ごと） */
const avatarSizeOf = (look: PostLayoutId) => (look === "flat" ? 44 : MOCHI_AVATAR);

/** 「〇〇 への返信」の札。押すと返信先の投稿を開く */
function ReplyContext({ event }: { event: NDKEvent }) {
  const tag = getReplyTag(event);
  // 返信先の人：e タグに作者が書いてあればそれ、なければ最後の p タグ（返信先の作者は最後に付けるのがふつう）
  const others = event.tags.filter((t) => t[0] === "p" && t[1] && t[1] !== event.pubkey).map((t) => t[1]);
  const pTag = (tag?.[4] && tag[4] !== event.pubkey ? tag[4] : undefined) ?? others.at(-1);
  const profile = useProfileValue(pTag);
  const flat = usePostLook().layout === "flat";
  if (!tag) return null;
  // Amethyst・記事と予定：ハイライト・話題・記事・予定の e タグは、返信先ではない（もとの記事などを指す）
  if (isCardKind(event)) return null;
  const parent = tag[0] === "e" && /^[0-9a-f]{64}$/.test(tag[1] ?? "") ? tag[1] : undefined;
  // 本文（16px 台）との差を詰める：飾りなしは 13px、もちもちの札は 12px
  const replyText = flat ? "text-[13px]" : "text-[12px]";
  return (
    <View className="flex-row">
      <Pressable
        accessibilityRole={parent ? "link" : undefined}
        accessibilityLabel={pTag ? (parent ? t("{name} への返信。返信先の投稿を開く", { name: displayName(profile, pTag) }) : t("{name} への返信", { name: displayName(profile, pTag) })) : t("返信")}
        disabled={!parent}
        onPress={() => parent && router.push(`/thread/${parent}`)}
        hitSlop={6}
        // 飾りなし：札にせず、灰色の文字だけ
        className={`max-w-full flex-row items-center gap-[4px] ${flat ? "" : "rounded-full bg-chip px-[8px] py-[2px]"}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <Icon name="corner-left" size={flat ? 13 : 12} tone="sub" weight={2.2} />
        {pTag ? <Avatar pubkey={pTag} size={flat ? 16 : 14} /> : null}
        <Txt tone="sub" className={`shrink ${replyText}`} numberOfLines={1}>
          {pTag ? (
            // 英語は「Replying to 名前」の順、日本語は「名前 への返信」
            isEnglish() ? (
              <>
                {t("への返信")}{" "}
                <Txt tone="fg" className={`${replyText} font-bold`}>
                  {displayName(profile, pTag)}
                </Txt>
              </>
            ) : (
              <>
                <Txt tone="fg" className={`${replyText} font-bold`}>
                  {displayName(profile, pTag)}
                </Txt>{" "}
                {t("への返信")}
              </>
            )
          ) : (
            t("返信")
          )}
        </Txt>
      </Pressable>
    </View>
  );
}

function Action({
  kind,
  icon,
  glyph,
  bump = false,
  count,
  active = false,
  pending = false,
  onPress,
  onLongPress,
  a11y,
  look,
  overlay,
  kick,
  fluid = false,
}: {
  kind: ActionKind;
  icon: IconName;
  /** アイコンの代わりに出すもの（自分が送ったスタンプなど） */
  glyph?: ReactNode;
  /** true になった瞬間に弾む */
  bump?: boolean;
  count?: string;
  /** 自分が済ませた（リポスト済み・Zap 済みなど） */
  active?: boolean;
  /** 押したけれど、まだ済んでいない（リレーが受け取る前・払っている最中）。淡く出す */
  pending?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  a11y: string;
  /** ボタンの形（設定 → 見た目） */
  look: ActionStyleId;
  /** もちもち：中身の幅で枠を決める（数の長い札があって、等幅の枠からはみ出す投稿だけ） */
  fluid?: boolean;
  /** ボタンの上に重ねる演出（Zap が払えたときの「+21」など） */
  overlay?: ReactNode;
  /**
   * 1 回きりの小さな動き（送れなかった：首を振る・Zap を払いはじめた：ぷるぷる）。fire が増えたときだけ動く。
   * 渡すボタン（リアクション・リポスト・Zap）だけに入れものを置く。動いていないあいだは、ふつうの View
   */
  kick?: { fire: number; kind: KickKind };
}) {
  // パソコンではマウスを乗せたときにも色を付ける
  const [hover, setHover] = useState(false);
  // 押すとぎゅっと縮み、離すとばねで弾んで戻る（押せる範囲は縮まない）
  const squish = useSquish(MOTION.pressIcon);
  // もちもちは 4 つの等幅枠の左に置く（数の有無で位置をずらさない）。
  // 数の長い札（スタンプ＋数・⚡ 2.1k）がある投稿だけは、等幅だと 375 の幅でとなりに重なるので、中身の幅をもとに分ける（fluid）。「⋯」は縮めない
  return (
    <View style={[
      look === "flat"
        ? { flexShrink: kind === "more" ? 0 : 1 }
        : kind === "more" ? { flexShrink: 0, alignItems: "flex-end" } : fluid ? { flexGrow: 1, flexShrink: 1, flexBasis: "auto", alignItems: "flex-start" } : { flex: 1, alignItems: "flex-start" },
      overlay ? { zIndex: 5 } : null,
    ]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a11y}
        disabled={!onPress && !onLongPress}
        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        onPress={onPress}
        onLongPress={onLongPress}
        onPressIn={squish.onPressIn}
        onPressOut={squish.onPressOut}
        onHoverIn={Platform.OS === "web" ? () => setHover(true) : undefined}
        onHoverOut={Platform.OS === "web" ? () => setHover(false) : undefined}
        delayLongPress={300}
      >
        {({ pressed }) => (
          // 淡くする（pending）・首を振る（kick）は、ボタンの面（ActionFace）そのものに付ける（入れものを重ねない）
          <SquishView style={squish.style}>
            <ActionFace look={look} kind={kind} icon={icon} glyph={glyph} count={count} active={active} lit={pressed || hover} bump={bump} pending={pending} kick={kick} />
          </SquishView>
        )}
      </Pressable>
      {overlay}
    </View>
  );
}

/** 送れなかった操作のボタンを揺らす（lib/reactionFx.ts の markFailed）。ほかの操作が失敗したとき・行が別の投稿になったときは 0 */
const failFire = (failed: { kind: FailKind; at: number } | undefined, kind: FailKind) => (failed?.kind === kind ? failed.at : 0);

/**
 * ⚡ の小さな動き：払いはじめた瞬間にぷるぷるっ（電気がたまる）、払えなかったら小さく首を振って元に戻る。どちらも 1 回だけ。
 * 払っているあいだは淡いまま（Pending）。払えたときは ZapPop（光の輪と「+21」）と弾む動き
 */
function useZapKick(zapping: boolean, failAt: number): { fire: number; kind: KickKind } {
  const charges = useRiseCount(zapping);
  const [st, setSt] = useState({ charges, failAt, fire: 0, kind: "wiggle" as KickKind });
  if (st.charges !== charges || st.failAt !== failAt) {
    const failed = failAt > st.failAt;
    const charged = charges > st.charges;
    setSt({ charges, failAt, fire: failed || charged ? st.fire + 1 : st.fire, kind: failed ? "shake" : charged ? "wiggle" : st.kind });
  }
  return st;
}

/**
 * Zap が払えた直後：⚡ のまわりに光の輪が広がり、「⚡ +21」が上へ浮かんで消える（Primal・Damus のように）。
 * 出すのは、本当に払えたあと（lib/reactionFx.ts の markZapped）だけ。動き終えたら部品ごと外す
 */
function ZapPop({ sats }: { sats: number }) {
  const [flash, setFlash] = useState(true);
  const [float, setFloat] = useState(true);
  if (!flash && !float) return null;
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 40, alignItems: "center", justifyContent: "center" }}>
      {flash ? (
        <FxOnce
          kind="flash"
          onDone={() => setFlash(false)}
          style={{ position: "absolute", width: 30, height: 30, borderRadius: 15, borderWidth: 3, borderColor: ACTION_COLORS.zap }}
        />
      ) : null}
      {float ? (
        <FxOnce kind="float" onDone={() => setFloat(false)} style={{ position: "absolute", bottom: "100%" }}>
          <View testID="zap-float" className="flex-row items-center rounded-full px-[8px] py-[2px]" style={{ backgroundColor: ACTION_COLORS.zap }}>
            <Txt className="text-[13px] font-bold" style={{ color: "#ffffff" }} numberOfLines={1} maxFontSizeMultiplier={1}>
              ⚡+{compactNumber(sats)}
            </Txt>
          </View>
        </FxOnce>
      ) : null}
    </View>
  );
}

/** いいね（ハート）のリアクションか（content が + のものは ♥ として数えている） */
const HEARTS = new Set(["♥", "❤️", "❤", "+", "♡"]);
const isHeart = (label: string) => HEARTS.has(label);

/** スタンプの札と操作ボタンの数で共用する表示判定。数が 0 の絵文字は呼ぶ側で除く */
const hasReactionChips = (look: "mochi" | "flat", labels: string[]) => labels.some((label) => look !== "flat" || !isHeart(label));

/**
 * 押されたリアクション。数の多い順に並べる。押すと同じ絵文字で自分も反応する（もう一度押すと取り消し。いくつでも付けられる）。
 * 並べ方は 設定 → 投稿の見た目（ReactionChips.tsx）
 */
export function Reactions({ event, max = 8 }: { event: NDKEvent; max?: number }) {
  countRender("Reactions");
  const s = useNoteStats(event.id);
  const canSign = useCanSign();
  const me = useAccount((a) => a.pubkey);
  const look = usePostLook().reaction;
  // 連打リアクション（遊び機能）がオンなら、noroshi-count の回数を札に「×N」で出す
  const rapidOn = usePlay("rapidReact");
  const items = useMemo<ReactionItem[]>(
    () =>
      Object.entries(s.emojis)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, max)
        .map(([label, n]) => {
          const others = Object.hasOwn(s.emojiBy, label) ? s.emojiBy[label].filter((p) => p !== me) : [];
          const isMine = Object.hasOwn(s.mine, label);
          // 自分のリアクションは、リレーが受け取ると id が付く（それまでは押した瞬間に足しただけ）
          // 他人が書いた中身を名前にしているので、Object の持ち物（constructor など）を読まない
          const url = Object.hasOwn(s.emojiUrls, label) ? s.emojiUrls[label] : undefined;
          const rapid = rapidOn && s.rapid && Object.hasOwn(s.rapid, label) && s.rapid[label] > 1 ? s.rapid[label] : undefined;
          return { label, n, url, mine: isMine, pending: isMine && !s.mine[label].id, by: isMine && me ? [me, ...others] : others, rapid };
        }),
    [s.emojis, s.emojiBy, s.emojiUrls, s.mine, s.rapid, rapidOn, me, max],
  );
  // この投稿を出しはじめた時刻を覚える（札の出入り・数の入れ替わりを動かすのは、出てしばらくたってからの変化だけ。
  // まだ札のない投稿でも覚えておく：はじめて付けた札をぽんっと出し、届かなかったらふわっと消すため）
  settledFor(event.id);
  // カスタム絵文字の画像は、署名を確かめたものだけ（stats.ts）
  const shown = items.length > 0;
  useEffect(() => {
    if (shown) wantReactionDetail(event.id, false);
  }, [event.id, shown]);
  // 飾りなし：いいね（ハート）だけなら札を出さない（数はハートのボタンに出す）
  const heartsOnly = look === "flat" && !hasReactionChips(look, items.map((it) => it.label));
  // この投稿に一度でも札があったら、なくなっても並びを残す（最後の札もふわっと消えてから外す。ReactionChips の useLeaving）。
  // 一度もなかった投稿（たいていの行）には、何も置かない
  const [had, setHad] = useState<string | null>(shown ? event.id : null);
  if (shown && had !== event.id) setHad(event.id);
  if (!shown && had !== event.id) return null;

  const press = (label: string) => {
    if (!canSign) return explainReadonly();
    // 押した瞬間に手ごたえを返す（届くのを待たない。届かなかったら runAction が「ブブッ」と知らせ、数を戻す）
    const had = Object.hasOwn(s.mine, label);
    feedback.pop(!had);
    // 届かなかったら、札は数を戻してふわっと消え（ReactionChips）、＋ のボタンが小さく揺れる
    const onFail = () => markFailed(event.id, "react");
    if (had) return runAction(() => unreact(event, label), t("{label} を取り消しました", { label: glyphLabel(label) }), undefined, { onFail });
    const content = label === "♥" ? "+" : label;
    const code = label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
    const url = code && Object.hasOwn(s.emojiUrls, label) ? s.emojiUrls[label] : undefined;
    const emoji = code && url ? { shortcode: code, url } : undefined;
    runAction(() => reactTo(event, content, emoji), t("{emoji} を送りました", { emoji: glyphLabel(label) }), undefined, { onFail });
  };

  // 一覧の行は使い回されるので、投稿ごとに作り直す（「まとめて 1 行」を開いた状態を、ほかの投稿に持ち越さない）
  if (heartsOnly) return null;
  return <ReactionChips key={event.id} look={look} eventId={event.id} items={items} total={s.likes} me={me} onPress={press} />;
}

/**
 * 返信・リポスト・＋（リアクション）・Zap と、その他のメニュー（Misskey と同じ並びに ⚡ を足したもの）。
 * ＋ は押すと絵文字・スタンプを選ぶ（いくつでも付けられる。付けたものを選ぶと取り消し）。長押しで「よく使う」の先頭（設定で選んだもの）をすぐ送る・取り消す。
 * リアクション済みなら、自分のリアクション（2 つまで）と ＋ を出す。読み取り専用のときは数だけ
 */
/** hideCounts：数を出さない（スレッドの開いた投稿。すぐ上の数の行 FocusStats と同じ数が 2 回並ぶため。読み上げの名前は変えない） */
export function NoteActions({ event, name, hideCounts = false }: { event: NDKEvent; name: string; hideCounts?: boolean }) {
  countRender("NoteActions");
  const s = useNoteStats(event.id);
  const canSign = useCanSign();
  const quick = usePrefs((p) => p.quickReaction);
  const oneTap = usePrefs((p) => p.oneTapZap);
  const look = usePostLook().action;
  // Zap は、払っているあいだ淡く、払えたら（zappedByMe）弾んで濃くなる
  const zapping = useZapPending(event.id);
  // 払えた直後なら、⚡ から「+21」を浮かべる
  const zapped = useZapFx((st) => st.byId[event.id]);
  const zapFx = zapped && recentZap(zapped) ? <ZapPop key={zapped.at} sats={zapped.sats} /> : null;
  // 送れなかった操作は、押した瞬間に足した数を戻したうえで、そのボタンを小さく揺らす
  const failed = useFailFx((st) => st.byId[event.id]);
  const zapKick = useZapKick(zapping, failFire(failed, "zap"));
  const mine = myLabels(s);
  const quickShown = quick.label === "+" ? "❤️" : quick.label;
  const flat = look === "flat";
  // 飾りなし：ハートのボタン（X・Bluesky と同じ）。押すと設定のリアクション（初めは ❤️）を付ける・外す、長押しで絵文字・スタンプを選ぶ。
  // ハートでないものを付けていたら、ハートの代わりにそれを出す
  const otherMine = mine.filter((l) => !isHeart(l));
  // 飾りなしのハートの数は、ハートだけを数える（ほかのスタンプは札に数が出るので、二重に数えない）。読み上げの数は今までどおり全体
  const hearts = flat ? Object.entries(s.emojis).reduce((n, [l, c]) => (isHeart(l) && c > 0 ? n + c : n), 0) : 0;
  // ハートの代わりに自分のスタンプ・ワンタップのものを出しているときは、そのアイコンにハートの数を添えると食い違うので、全体の数
  const flatHeartIcon = flat && otherMine.length === 0 && isHeartQuick(quick.label);
  const reactCount = flatHeartIcon ? hearts : s.likes;
  // ワンタップで付けるものをハートでないもの（スタンプなど）にしていたら、まだ付けていないあいだは、それを淡く出す（押すと何が付くかわかるように）
  const flatGlyph = !flat ? undefined : otherMine.length > 0 ? (
    <Pending on={!s.mine[otherMine.at(-1)!]?.id}>
      <ReactionGlyph label={glyphLabel(otherMine.at(-1)!)} url={Object.hasOwn(s.emojiUrls, otherMine.at(-1)!) ? s.emojiUrls[otherMine.at(-1)!] : undefined} size={16} />
    </Pending>
  ) : !isHeartQuick(quick.label) ? (
    <View testID="quick-reaction-glyph" style={{ opacity: 0.6 }}>
      <ReactionGlyph label={quick.label} url={quick.url} size={16} />
    </View>
  ) : undefined;
  const reactGlyph = flat
    ? flatGlyph
    : mine.length > 0 ? (
      // 自分のスタンプはいちばん新しい 1 つだけ（2 つ並べる・＋ を添えると、375 の幅で ⚡ の札に重なった）。
      // 押すと足す・取り消すのは今までどおり（読み上げの名前に書いてある）
      <View className="flex-row items-center">
        {mine.slice(-1).map((l) => (
          <Pending key={l} on={!s.mine[l]?.id}>
            <ReactionGlyph label={glyphLabel(l)} url={Object.hasOwn(s.emojiUrls, l) ? s.emojiUrls[l] : undefined} size={15} />
          </Pending>
        ))}
      </View>
    ) : undefined;

  // 詰めて、間を均等にあける（狭い iPhone のスレッドの返信でもはみ出さない）
  // もちもちで、等幅の枠に入りきらない札（3 文字からの数・自分のスタンプ＋数）がある投稿だけ、中身の幅で枠を分ける
  const shown = hideCounts ? [] : [s.replies, s.reposts, reactCount, s.zapSats].filter((n) => n > 0).map((n) => compactNumber(n));
  const fluid = !flat && (shown.some((c) => c.length >= 3) || (mine.length > 0 && !hideCounts && reactCount > 0));

  return (
    <RollScope.Provider value={event.id}>
    <View
      className="flex-row items-center"
      style={actionRowStyle(look)}
    >
      <Action
        look={look}
        fluid={fluid}
        kind="reply"
        icon="reply"
        count={!hideCounts && s.replies ? compactNumber(s.replies) : undefined}
        a11y={t("返信 {n}件。返信する", { n: s.replies })}
        onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: event.id } }) : explainReadonly}
        // 長押し：ふつうの返信か、落書きで返信か（元の投稿の画像・カードの上に描いて返す）
        onLongPress={canSign ? () => openReplyMenu(event) : undefined}
      />
      <Action
        look={look}
        fluid={fluid}
        kind="repost"
        icon="repost"
        count={!hideCounts && s.reposts ? compactNumber(s.reposts) : undefined}
        active={s.repostedByMe}
        bump={s.repostedByMe && justReacted(event.id)}
        pending={s.repostedByMe && !s.myRepostId}
        kick={{ fire: failFire(failed, "repost"), kind: "shake" }}
        a11y={s.repostedByMe ? t("リポスト {n}件、リポスト済み", { n: s.reposts }) : t("リポスト {n}件", { n: s.reposts })}
        onPress={canSign ? () => openRepostMenu(event) : explainReadonly}
      />
      <Action
        look={look}
        fluid={fluid}
        kind="react"
        icon={flat ? (s.likedByMe ? "heart-filled" : "heart") : "plus"}
        glyph={reactGlyph}
        bump={s.likedByMe && justReacted(event.id)}
        count={!hideCounts && reactCount ? compactNumber(reactCount) : undefined}
        active={s.likedByMe}
        kick={{ fire: failFire(failed, "react"), kind: "shake" }}
        a11y={
          flat
            ? mine.length > 0
              ? t("いいね {n}件、{mine} でリアクション済み。押すと {quick} を付ける・外す、長押しで絵文字・スタンプを選ぶ", { n: s.likes, mine: mine.map(glyphLabel).join(t("・")), quick: quickShown })
              : t("いいね {n}件。押すと {quick} を付ける、長押しで絵文字・スタンプを選ぶ", { n: s.likes, quick: quickShown })
            : mine.length > 0
              ? t("リアクション {n}件、{mine} でリアクション済み。押すと絵文字・スタンプを足す・取り消す", { n: s.likes, mine: mine.map(glyphLabel).join(t("・")) })
              : t("リアクション {n}件。押すと絵文字・スタンプを選ぶ、長押しで {quick} をすぐ送る", { n: s.likes, quick: quickShown })
        }
        onPress={canSign ? () => (flat ? toggleQuickReaction(event) : openReactionPicker(event)) : explainReadonly}
        onLongPress={canSign ? () => (flat ? openReactionPicker(event) : toggleQuickReaction(event)) : undefined}
      />
      <Action
        look={look}
        fluid={fluid}
        kind="zap"
        icon={s.zappedByMe ? "zap-filled" : "zap"}
        // 確かめられない Zap だけのときは「?」（額は足さない。Zap のサーバーに聞けない・聞かない設定のとき。stats.ts）
        count={hideCounts ? undefined : s.zapSats ? compactNumber(s.zapSats) : s.zapUnverified ? "?" : undefined}
        // 済んだ色は自分が送ったときだけ（ほかの人の Zap は数で示す。リポスト・リアクションと同じ意味にそろえる）
        active={s.zappedByMe}
        bump={s.zappedByMe && justReacted(event.id)}
        pending={zapping}
        overlay={zapFx}
        kick={zapKick}
        a11y={oneTap ? t("Zap {sats} sats。押すと既定の金額をすぐ送る（長押しで金額を選ぶ）", { sats: s.zapSats }) : t("Zap {sats} sats。長押しで金額を選んですぐ送る", { sats: s.zapSats })}
        onPress={canSign ? () => (oneTap ? quickZap(event) : router.push({ pathname: "/zap", params: { event: event.id } })) : explainReadonly}
        onLongPress={canSign ? () => (oneTap ? router.push({ pathname: "/zap", params: { event: event.id } }) : openQuickZapMenu(event, name)) : undefined}
      />
      <Action look={look} kind="more" icon="more" a11y={t("その他の操作")} onPress={() => openNoteMenu(event, name)} />
    </View>
    </RollScope.Provider>
  );
}


/** 炎の段階ごとの、炎の大きさと色（燃える投稿。動かさない） */
const FLAME_SIZE: Record<Exclude<BurnLevel, 0>, number> = { 1: 13, 2: 16, 3: 19, 4: 22 };
const flameTone = (level: BurnLevel) => (level <= 1 ? "sub" : level === 2 ? "accent" : "hot") as "sub" | "accent" | "hot";

/** のろし中の印（炎と、右上へ立ちのぼるけむり）。炎の段階（燃える投稿）で大きさと色が変わる */
function Smoke({ level = 2 }: { level?: Exclude<BurnLevel, 0> }) {
  return (
    <View pointerEvents="none" className="h-[22px] w-[34px]">
      <View className="absolute bottom-[1px] left-[2px]">
        <Icon name="flame" size={FLAME_SIZE[level]} tone={flameTone(level)} />
      </View>
      <View className="absolute left-[15px] top-[10px] h-[7px] w-[7px] rounded-full bg-sub" style={{ opacity: 0.35 }} />
      <View className="absolute left-[20px] top-[5px] h-[8px] w-[8px] rounded-full bg-sub" style={{ opacity: 0.25 }} />
      <View className="absolute left-[25px] top-[0px] h-[9px] w-[9px] rounded-full bg-sub" style={{ opacity: 0.16 }} />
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
          accessibilityLabel={t("のろしが {n} 人に継がれました。広がりを見る", { n: reposts })}
          onPress={() => router.push(`/spread/${event.id}`)}
          hitSlop={6}
          className="ml-auto flex-row items-center gap-[3px]"
        >
          <Icon name="flame" size={14} tone="accent" />
          <Txt tone="accent" className="text-[12px] font-bold">
            {t("{n} 人が継いだ", { n: reposts })}
          </Txt>
          <Icon name="chevron-right" size={14} tone="accent" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** スレッドの主役の数の行（返信・リポスト・リアクション・sats）。ないものは出さない。押すと、反応した人の画面のそのタブを開く */
function FocusStats({ event }: { event: NDKEvent }) {
  const s = useNoteStats(event.id);
  // unit：数のうしろに出す言葉（英語では数で単数・複数を変える）
  const items: { n: number; label: string; unit: string; tab?: "like" | "repost" | "zap" }[] = [
    { n: s.replies, label: t("返信"), unit: isEnglish() ? t("返信（数のあと）", { n: s.replies }) : t("返信") },
    { n: s.reposts, label: t("リポスト"), unit: isEnglish() ? t("リポスト（数のあと）", { n: s.reposts }) : t("リポスト"), tab: "repost" as const },
    { n: s.likes, label: t("リアクション"), unit: isEnglish() ? t("リアクション（数のあと）", { n: s.likes }) : t("リアクション"), tab: "like" as const },
    { n: s.zapSats, label: "sats", unit: "sats", tab: "zap" as const },
    // 確かめられない Zap（額は出さない）。sats が出ているときは出さない
    ...(s.zapSats > 0 ? [] : [{ n: s.zapUnverified ?? 0, label: t("確かめられない Zap"), unit: t("確かめられない Zap"), tab: "zap" as const }]),
  ].filter((x) => x.n > 0);
  if (items.length === 0) return null;
  // 数は投稿の下のボタンと同じく、変わったときにふわっと入れ替わる（開いた投稿の操作の段は数を出さないので、ここで見せる）
  const num = (x: (typeof items)[number]) => (
    <RollingCount value={formatNumber(x.n)}>
      <Txt className="text-[13px] font-bold" style={{ flexShrink: 0 }}>{formatNumber(x.n)}</Txt>
    </RollingCount>
  );
  return (
    <RollScope.Provider value={event.id}>
    <View className="flex-row flex-wrap gap-x-[14px] gap-y-[4px] border-t border-line pt-[10px]">
      {items.map((x) =>
        x.tab ? (
          <Pressable
            key={x.label}
            accessibilityRole="link"
            accessibilityLabel={t("{label} {n}。押すとだれが反応したかを見る", { label: x.label, n: formatNumber(x.n) })}
            hitSlop={6}
            onPress={() => router.push({ pathname: "/reactions/[id]", params: { id: event.id, tab: x.tab } })}
            style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
          >
            {/* 押せる数には「>」を付ける（押せない「返信」と見分けられるように）。並びは中の View で */}
            <View className="flex-row items-center">
              {num(x)}
              <Txt tone="sub" className="ml-[4px] text-[13px]">{x.unit}</Txt>
              <View className="ml-[2px]">
                <Icon name="chevron-right" size={12} tone="sub" />
              </View>
            </View>
          </Pressable>
        ) : (
          <View key={x.label} className="flex-row items-center">
            {num(x)}
            <Txt tone="sub" className="ml-[4px] text-[13px]">{x.unit}</Txt>
          </View>
        ),
      )}
    </View>
    </RollScope.Provider>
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
      <LikeTarget.Provider value={showStats ? event : null}>
      <View className="gap-[10px]">
        <FocusAuthor pubkey={event.pubkey} />
        <FocusCollab event={event} />
        {hideReplyContext ? null : <ReplyContext event={event} />}
        {/* 件名・書き直し（kind 1010）・橋渡し・via・知らない種類のカード（NoteMain.tsx） */}
        <NoteMain key={event.id} event={event} focus selectable size="lg" />
        <NoteExtras event={event} />
        <Reactions event={event} max={40} />
        <FocusMeta event={event} />
        {/* Zap コメントの吹き出し（遊び機能。オフなら何も出さない） */}
        <ZapBubbles event={event} />
        <FocusStats event={event} />
        {showStats ? (
          // 下の線は返信との区切り（ThreadSeparator）が引くので、上だけ
          <View className="border-t border-line py-[4px]">
            <NoteActions event={event} name={name} hideCounts />
          </View>
        ) : null}
      </View>
      </LikeTarget.Provider>
    );
  }

  // 写真をダブルタップすると、この投稿にいいね（LikeTarget。操作のボタンを出す投稿だけ）
  return (
    <LikeTarget.Provider value={showStats ? event : null}>
      <ListBody event={event} name={name} showStats={showStats} hideReplyContext={hideReplyContext} />
    </LikeTarget.Provider>
  );
}

/** 一覧の 1 件：左にアイコン、右に名前・本文・操作の 2 列（もちもちはアイコンにその人の色の輪） */
function ListBody({ event, name, showStats, hideReplyContext }: { event: NDKEvent; name: string; showStats: boolean; hideReplyContext?: boolean }) {
  const look = usePostLook().layout;
  // 共同投稿（noroshi-collab のある投稿）だけ、承認のようすを見張る小さな部品にする（ふつうの行は置き場を見ない）
  const collab = useMemo(() => collabInvitees(event).length > 0, [event]);
  const flat = look === "flat";
  return (
    <View className="flex-row" style={{ gap: flat ? 10 : 11 }}>
      <AvatarLink pubkey={event.pubkey} size={avatarSizeOf(look)} ring={!flat} />
      <View className="flex-1" style={{ minWidth: 0, gap: flat ? 2 : 4 }}>
        {collab ? <CollabHead event={event} look={look} /> : <NameLine pubkey={event.pubkey} createdAt={event.created_at} look={look} />}
        {hideReplyContext ? null : <ReplyContext event={event} />}
        {/* 一覧の行は使い回されるので、投稿ごとに作り直す（閲覧注意を開いた状態などを持ち越さない） */}
        <NoteMain key={event.id} event={event} collapse size="big" />
        <NoteExtras event={event} />
        {showStats ? (
          <View className={flat ? "gap-[6px] pt-[2px]" : "gap-[8px] pt-[4px]"}>
            <Reactions event={event} />
            <NoteActions event={event} name={name} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** 共同投稿の行の名前（「A と B」。承認した人だけ）と、自分の投稿なら承認待ち（nostr/collab.ts） */
function CollabHead({ event, look }: { event: NDKEvent; look: PostLayoutId }) {
  const collab = useCollab(event);
  return (
    <>
      <NameLine pubkey={event.pubkey} createdAt={event.created_at} look={look} collab={collab.accepted} />
      <CollabPending author={event.pubkey} pending={collab.pending} />
    </>
  );
}

/** リポストの中の投稿。タップでスレッド、長押しでその投稿のメニュー（長押しのあいだは、ふつうの投稿と同じく枠ごと沈む） */
function InnerNote({ event }: { event: NDKEvent }) {
  const profile = useProfileValue(event.pubkey);
  const framePress = useFramePress();
  return (
    <Pressable
      onPress={() => router.push(`/thread/${event.id}`)}
      onLongPress={() => {
        framePress?.onLongPress();
        openNoteMenu(event, displayName(profile, event.pubkey));
      }}
      onPressIn={framePress?.onPressIn}
      onPressOut={framePress?.onPressOut}
      unstable_pressDelay={60}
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
  // 他人が書いたタグなので、16 進数でない id・長すぎる手がかりでも投げないように作る（lib/nip19Safe.ts）
  const targetRef =
    eTag && isHex64(eTag[1])
      ? eTag[2] || eTag[4]
        ? (safeNevent(eTag[1], [eTag[2]], eTag[4] || repost.tagValue("p")) ?? eTag[1])
        : eTag[1]
      : undefined;
  const fetched = useFetchEvent(embedded || !targetRef ? false : targetRef);
  const inner = embedded ?? fetched;
  const me = useAccount((s) => s.pubkey);

  useEffect(() => {
    if (inner) watchStats([inner], me);
  }, [inner, me]);

  // 「読み込み中…」のあとに届いた元の投稿は、ふわっと入れ替える（Enter の fade）。はじめから手元にあったもの（行の使い回し・
  // スクロールで戻ってきた行）は動かさない。行は使い回されるので、リポストが替わったら決め直す
  const [load, setLoad] = useState({ id: repost.id, waited: !inner });
  if (load.id !== repost.id) setLoad({ id: repost.id, waited: !inner });
  const waited = load.id === repost.id ? load.waited : !inner;
  // 共同投稿の承認のリポスト：「B がリポスト」の見出しではなく、共同投稿（A と B）として出す。
  // 見出しに残すのは、承認した人でないリポストした人だけ（いなければ見出しを出さない）
  const { accepted } = useCollab(inner);
  const allReposters = reposters.length > 0 ? reposters : [repost.pubkey];
  const headReposters = accepted.length > 0 ? allReposters.filter((p) => !accepted.includes(p)) : allReposters;
  const body = inner ? (
    waited ? (
      <Enter playKey={inner.id} kind="fade">
        <InnerNote event={inner} />
      </Enter>
    ) : (
      <InnerNote event={inner} />
    )
  ) : (
    <Txt tone="sub" className="text-[12px]">
      {inner === null ? t("元の投稿が見つかりません") : t("読み込み中…")}
    </Txt>
  );
  if (inner && headReposters.length === 0) return <View testID="collab-repost">{body}</View>;
  return (
    <RepostLayout
      reposters={headReposters}
      author={inner?.pubkey ?? [eTag?.[4], repost.tagValue("p")].find((p) => !!p && /^[0-9a-f]{64}$/.test(p))}
      createdAt={repost.created_at}
      targetId={eTag?.[1]}
    >
      {body}
    </RepostLayout>
  );
}

/** リポストの見出しと、元の投稿の並べ方（設定 → 投稿の見た目 の「リポスト」）。設定の見本でも使う */
export function RepostLayout({
  reposters,
  author,
  createdAt,
  targetId,
  children,
}: {
  reposters: string[];
  author?: string;
  createdAt?: number;
  targetId?: string;
  children: ReactNode;
}) {
  const layout = usePostLook().layout;
  return (
    <View className="gap-[6px]">
      {/* 見出しは名前の列に字下げ（くすぶり中の札と同じ。下の投稿のアイコンと縦に重ねない） */}
      <View style={{ paddingLeft: avatarSizeOf(layout) + (layout === "flat" ? 10 : 11) }}>
      <RepostHead look="smoke" reposters={reposters} author={author} createdAt={createdAt} targetId={targetId} />
      </View>
      {children}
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
    countRender("NoteRow", event.id);
    const repost = isRepost(event);
    const profile = useProfileValue(event.pubkey);
    const { colors } = useTheme();
    // 炎の段階（0 は燃えていない。燃える投稿がオンなら 4 段階、オフなら前からの「のろし中」だけ）
    const heat = useHeat(event);
    const layout = usePostLook().layout;
    // 枠（PostFrame）の中なら、押すとカードごと沈み、長押しのあいだはゆっくり沈み続ける
    const framePress = useFramePress();
    const radius = framePress?.round ? MOCHI_RADIUS - 2 : (framePress?.radius ?? 0);
    // 行そのものが押せる（スレッドを開く）ときは、スクリーンリーダーに「誰の・いつの投稿」かを伝える
    const pressable = !repost && !focus;
    const showHot = heat > 0 && !repost && !focus;
    const heatColor = heat <= 1 ? colors.sub : heat === 2 ? colors.accent : colors.hot;
    // パソコンではマウスを乗せた行をうすく塗る
    const [hovered, setHovered] = useState(false);
    const hoverable = Platform.OS === "web" && !selected && !highlight && !focus;
    // 押しているあいだは、行をふわっと淡く塗る（離すとゆっくり消える）
    const glow = usePressGlow();
    const glows = !focus && !repost;
    return (
      <Pressable
        onHoverIn={hoverable ? () => setHovered(true) : undefined}
        onHoverOut={hoverable ? () => setHovered(false) : undefined}
        onPress={repost || focus ? undefined : () => router.push(`/thread/${event.id}`)}
        onLongPress={
          repost
            ? undefined
            : () => {
                // 長押しのあいだ沈んでいた投稿が、メニューが開くのに合わせてぽんと戻る（iPhone の長押しメニューのように）
                if (glows) framePress?.onLongPress();
                openNoteMenu(event, displayName(profile, event.pubkey));
              }
        }
        onPressIn={
          glows
            ? () => {
                glow.onPressIn();
                framePress?.onPressIn();
              }
            : undefined
        }
        onPressOut={
          glows
            ? () => {
                glow.onPressOut();
                framePress?.onPressOut();
              }
            : undefined
        }
        // スクロールしはじめただけの指で、行を塗らない
        unstable_pressDelay={60}
        delayLongPress={350}
        className={`${layout === "flat" ? "px-[14px] pb-[4px] pt-[12px]" : "px-[16px] pb-[8px] pt-[13px]"} ${selected ? "bg-soft" : highlight ? "bg-chip" : ""}`}
        style={[
          radius ? { borderRadius: radius } : null,
          showHot
            ? {
                // おもちのカードは角が丸いので、左の線は引かずに淡い地だけ。
                // 段階 1（くすぶり中）も線を引かない（灰色の線は「のろし」の印に見えず、描き崩れに見えた）。札と淡い地だけで示す。
                // 段階 2 からは、線の分だけ左の余白を引いて、上下の行とアイコンの位置をそろえる
                ...(heat < 2 || framePress?.round || radius > 0
                  ? null
                  : { borderLeftWidth: heat + 1, borderLeftColor: heatColor, paddingLeft: (layout === "flat" ? 14 : 16) - (heat + 1) }),
                experimental_backgroundImage: `linear-gradient(90deg, ${heat <= 1 ? colors.chip : heat === 2 ? colors.soft : withAlpha(colors.hot, heat === 4 ? 0.2 : 0.12)}, transparent 65%)`,
              }
            : null,
          hoverable && hovered ? { backgroundColor: colors.chip } : null,
        ]}
        accessibilityRole={pressable ? "button" : undefined}
        accessibilityLabel={pressable ? t("{name} の投稿、{time}", { name: displayName(profile, event.pubkey), time: relativeTime(event.created_at, nowSec()) }) : undefined}
        accessibilityHint={focus ? undefined : t("タップでスレッドを開きます。長押しでメニュー")}
      >
        {glows ? <PressGlow glow={glow.glow} radius={radius} /> : null}
        {showHot ? (
          <View className="mb-[4px] flex-row items-center gap-[6px]" style={{ paddingLeft: avatarSizeOf(layout) + (layout === "flat" ? 10 : 11) }}>
            <View testID={`burn-level-${heat}`} className={`flex-row items-center gap-[4px] rounded-full px-[9px] py-[2px] ${heat <= 1 ? "bg-chip" : heat === 4 ? "bg-hot" : "bg-soft"}`}>
              {/* くすぶり中は、灰色のけむりの丸が汚れに見えたので、札の中の小さな炎だけ */}
              {heat <= 1 ? <Icon name="flame" size={12} tone="sub" /> : null}
              <Txt tone={heat <= 1 ? "sub" : heat === 2 ? "accent" : heat === 4 ? "panel" : "hot"} className="text-[11.5px] font-bold">
                {t(BURN_LABELS[heat as Exclude<BurnLevel, 0>])}
              </Txt>
            </View>
            {heat >= 2 ? <Smoke level={heat as Exclude<BurnLevel, 0>} /> : null}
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
