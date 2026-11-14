import { NDKEvent, NDKKind, getReplyTag } from "@nostr-dev-kit/ndk";
import { isHex64, safeNevent } from "@/lib/nip19Safe";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";

import { usePrefs } from "@/lib/prefs";
import { compactNumber, displayName, formatNumber, fullTime, relativeTime, shortNpub } from "@/lib/format";
import { justReacted, markFailed, recentZap, useFailFx, useZapFx, type FailKind } from "@/lib/reactionFx";
import { countRender } from "@/nostr/diagnostics";
import { unreact, reactTo } from "@/nostr/actions";
import { useAccount, useCanSign } from "@/nostr/account";
import { remember, useFetchEvent } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { useNip05 } from "@/nostr/nip05";
import { useTheme } from "@/theme/ThemeProvider";
import { ACTION_COLORS, isDesignId, personColor, type ActionKind, type ActionStyleId, type PostLayoutId } from "@/theme/postLook";
import { mixColor, withAlpha } from "@/theme/themes";
import { myLabels, useNoteStats, wantReactionDetail, watchStats } from "@/nostr/stats";
import { useZapPending } from "@/nostr/wallet";
import { Avatar } from "../Avatar";
import { Icon, type IconName } from "../icons/Icon";
import { FxOnce, Kick, useRiseCount, type KickKind } from "../Flair";
import { MOTION, Pending, PressGlow, SquishView, usePressGlow, useSquish } from "../motion";
import { BodyFont, Txt } from "../Txt";
import { ActionFace, actionRowStyle, plusInk } from "./ActionFace";
import { RepostHead } from "./RepostHeads";
import { Enter } from "../Enter";
import { glyphLabel, ReactionChips, ReactionGlyph, type ReactionItem } from "./ReactionChips";
import { NoteMain } from "./NoteMain";
import { NoteExtras } from "./NoteExtras";
import { ComedyStage } from "./ComedyStage";
import { FrameKindReset, MOCHI_RADIUS, useFramePress } from "./PostFrame";
import { DesignBody, designBodyFont, designNameFont, DESIGN_HOT_INDENT, OWN_HOT } from "./DesignLayouts";
import { HotCount, useHot } from "./hot";
import { KusaPatch } from "./KusaPatch";
import { comedyFeel } from "./comedyFeel";
import { KUSA, undoWord } from "@/lib/comedy";
import { explainReadonly, openNoteMenu, openReactionPicker, openRepostMenu, quickZap, runAction, toggleQuickReaction } from "./noteMenu";
// ⚡ の長押し：金額の並びから選んですぐ送る（Amethyst・細かい動き（書く））
import { openQuickZapMenu } from "./quickZapMenu";
import { isCardKind } from "./RichKindCards";
import { LikeTarget } from "./likeTarget";
// 細かい動き：数の入れ替わり（行が別の投稿に使い回されたときは動かさない）・時刻を押すと正確な日時
import { RollScope } from "./RollingCount";
import { settledFor } from "./rollingDirection";
import { RelativeTime, TimeStamp } from "./TimeStamp";
// パソコン：名前・アイコンにマウスを乗せると小さなプロフィールのカード
import { HoverCardAnchor } from "../hover/HoverCard";
import { isEnglish, t } from "@/i18n";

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
function NameLine({ pubkey, createdAt, look = "standard" }: { pubkey: string; createdAt?: number; look?: PostLayoutId }) {
  const profile = useProfileValue(pubkey);
  const nip05 = typeof profile?.nip05 === "string" ? profile.nip05.trim() : "";
  const ok = useNip05(pubkey, nip05 || undefined);
  const { light } = useTheme();
  const compact = look === "compact";
  const mochi = look === "mochi";
  const name = (
    <HoverCardAnchor pubkey={pubkey} style={{ flexShrink: 1, minWidth: 0 }}>
      <Txt
        round={mochi}
        className={`shrink ${mochi ? "text-[15.5px]" : "font-bold"} ${compact ? "text-[14px]" : mochi ? "" : "text-[15px]"}`}
        numberOfLines={1}
        onPress={() => router.push(`/user/${pubkey}`)}
        accessibilityRole="link"
      >
        {displayName(profile, pubkey)}
      </Txt>
    </HoverCardAnchor>
  );
  return (
    <View className="flex-row items-center gap-[5px]">
      {look === "marker" ? (
        // 名前の下半分に、その人の色の蛍光ペン
        <View className="shrink" style={{ minWidth: 0 }}>
          <View
            pointerEvents="none"
            style={{ position: "absolute", left: -2, right: -2, bottom: 2, height: 8, borderRadius: 3, backgroundColor: withAlpha(personColor(pubkey), light ? 0.42 : 0.5) }}
          />
          {name}
        </View>
      ) : (
        name
      )}
      {nip05 && ok === true ? (
        <View className="shrink flex-row items-center gap-[2px]" style={{ minWidth: 0 }}>
          <Icon name="check" size={12} tone="accent" weight={2.8} />
          <Txt tone="sub" className="shrink text-[12px]" numberOfLines={1}>
            {nip05.replace(/^_@/, "")}
          </Txt>
        </View>
      ) : null}
      {look === "marker" || mochi ? (
        <View className="ml-auto shrink-0 rounded-full bg-chip px-[8px] py-[1px]">
          <TimeStamp key={createdAt} at={createdAt} className="text-[11.5px] font-bold" />
        </View>
      ) : (
        // 押すと正確な日時（年月日 時分）に変わる
        <TimeStamp key={createdAt} at={createdAt} className={`ml-auto shrink-0 pl-[6px] ${compact ? "text-[11.5px]" : "text-[12px]"}`} />
      )}
    </View>
  );
}

/** 便箋の見出し：その人の色の地に、アイコン・名前・呼び名。右に時刻の消印 */
function LetterHead({ pubkey, createdAt }: { pubkey: string; createdAt?: number }) {
  const profile = useProfileValue(pubkey);
  const nip05 = typeof profile?.nip05 === "string" ? profile.nip05.trim() : "";
  const ok = useNip05(pubkey, nip05 || undefined);
  const { light } = useTheme();
  const color = personColor(pubkey);
  return (
    <View
      className="flex-row items-center gap-[9px] rounded-[12px] px-[10px] py-[7px]"
      style={{ backgroundColor: withAlpha(color, light ? 0.15 : 0.2), borderWidth: 1.5, borderStyle: "dashed", borderColor: withAlpha(color, light ? 0.5 : 0.6) }}
    >
      <AvatarLink pubkey={pubkey} size={34} />
      <View className="flex-1 gap-[1px]" style={{ minWidth: 0 }}>
        <Txt className="text-[14.5px] font-bold" numberOfLines={1} onPress={() => router.push(`/user/${pubkey}`)} accessibilityRole="link">
          {displayName(profile, pubkey)}
        </Txt>
        {nip05 && ok === true ? (
          <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
            {nip05.replace(/^_@/, "")}
          </Txt>
        ) : null}
      </View>
      {/* 消印：その人の色の丸い枠を、少し傾けて */}
      <View
        className="shrink-0 items-center justify-center rounded-full px-[8px]"
        style={{ minWidth: 40, height: 26, borderWidth: 2, borderColor: color, transform: [{ rotate: "-10deg" }] }}
      >
        <RelativeTime at={createdAt} className="text-[11px] font-bold" style={{ color }} accessibilityLabel={fullTime(createdAt)} />
      </View>
    </View>
  );
}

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
  const layout = usePrefs((p) => p.postLayout);
  const mochi = layout === "mochi";
  return (
    <View className="flex-row items-center gap-[10px]">
      <AvatarLink pubkey={pubkey} size={mochi ? 54 : 48} ring={mochi} />
      <View className="flex-1 gap-[2px]">
        <Txt
          round={mochi || layout === "neon"}
          className={mochi ? "text-[17.5px]" : "text-[17px] font-bold"}
          style={designNameFont(layout)}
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
/** もちもちのアイコン（輪を含む大きさ） */
const MOCHI_AVATAR = 50;

/** 「〇〇 への返信」の札。押すと返信先の投稿を開く */
function ReplyContext({ event }: { event: NDKEvent }) {
  const tag = getReplyTag(event);
  // 返信先の人：e タグに作者が書いてあればそれ、なければ最後の p タグ（返信先の作者は最後に付けるのがふつう）
  const others = event.tags.filter((t) => t[0] === "p" && t[1] && t[1] !== event.pubkey).map((t) => t[1]);
  const pTag = (tag?.[4] && tag[4] !== event.pubkey ? tag[4] : undefined) ?? others.at(-1);
  const profile = useProfileValue(pTag);
  if (!tag) return null;
  // Amethyst・記事と予定：ハイライト・話題・記事・予定の e タグは、返信先ではない（もとの記事などを指す）
  if (isCardKind(event)) return null;
  const parent = tag[0] === "e" && /^[0-9a-f]{64}$/.test(tag[1] ?? "") ? tag[1] : undefined;
  return (
    <View className="flex-row">
      <Pressable
        accessibilityRole={parent ? "link" : undefined}
        accessibilityLabel={pTag ? (parent ? t("{name} への返信。返信先の投稿を開く", { name: displayName(profile, pTag) }) : t("{name} への返信", { name: displayName(profile, pTag) })) : t("返信")}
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
            // 英語は「Replying to 名前」の順、日本語は「名前 への返信」
            isEnglish() ? (
              <>
                {t("への返信")}{" "}
                <Txt tone="fg" className="text-[11.5px] font-bold">
                  {displayName(profile, pTag)}
                </Txt>
              </>
            ) : (
              <>
                <Txt tone="fg" className="text-[11.5px] font-bold">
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
  // すっきり（前の形）は横に均等に広げ、「⋯」は広げない。新聞は表のように同じ幅で並べる。ほかの形は詰めて並べる（行の側で間をあける）
  const grow = (look === "simple" || look === "news") && kind !== "more";
  return (
    <View
      style={[grow ? { flex: 1, alignItems: look === "news" ? "stretch" : "flex-start" } : { flexShrink: kind === "more" ? 0 : 1 }, overlay ? { zIndex: 5 } : null]}
    >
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
        {({ pressed }) => {
          const face = (
            <Pending on={pending}>
              <ActionFace look={look} kind={kind} icon={icon} glyph={glyph} count={count} active={active} lit={pressed || hover} bump={bump} />
            </Pending>
          );
          return (
            <SquishView style={squish.style}>
              {kick ? (
                <Kick fire={kick.fire} kind={kick.kind} swap>
                  {face}
                </Kick>
              ) : (
                face
              )}
            </SquishView>
          );
        }}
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

/**
 * 押されたリアクション。数の多い順に並べる。押すと同じ絵文字で自分も反応する（もう一度押すと取り消し。いくつでも付けられる）。
 * 並べ方は 設定 → 投稿の見た目（ReactionChips.tsx）
 */
export function Reactions({ event, max = 8 }: { event: NDKEvent; max?: number }) {
  countRender("Reactions");
  const s = useNoteStats(event.id);
  const canSign = useCanSign();
  const me = useAccount((a) => a.pubkey);
  const look = usePrefs((p) => p.reactionStyle);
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
          return { label, n, url, mine: isMine, pending: isMine && !s.mine[label].id, by: isMine && me ? [me, ...others] : others };
        }),
    [s.emojis, s.emojiBy, s.emojiUrls, s.mine, me, max],
  );
  // この投稿を出しはじめた時刻を覚える（札の出入り・数の入れ替わりを動かすのは、出てしばらくたってからの変化だけ。
  // まだ札のない投稿でも覚えておく：はじめて付けた札をぽんっと出し、届かなかったらふわっと消すため）
  settledFor(event.id);
  // 押した人の顔・カスタム絵文字の画像は、署名を確かめたものだけ（stats.ts）。顔を出す並べ方のときは顔も確かめる
  const shown = items.length > 0;
  const faces = look === "faces" || look === "summary";
  useEffect(() => {
    if (shown) wantReactionDetail(event.id, faces);
  }, [event.id, shown, faces]);
  // この投稿に一度でも札があったら、なくなっても並びを残す（最後の札もふわっと消えてから外す。ReactionChips の useLeaving）。
  // 一度もなかった投稿（たいていの行）には、何も置かない
  const [had, setHad] = useState<string | null>(shown ? event.id : null);
  if (shown && had !== event.id) setHad(event.id);
  if (!shown && had !== event.id) return null;

  const press = (label: string) => {
    if (!canSign) return explainReadonly();
    // 押した瞬間に手ごたえを返す（届くのを待たない。届かなかったら runAction が「ブブッ」と知らせ、数を戻す）。ハリセンはバシッ
    const had = Object.hasOwn(s.mine, label);
    comedyFeel(event, label, !had);
    // 届かなかったら、札は数を戻してふわっと消え（ReactionChips）、＋ のボタンが小さく揺れる
    const onFail = () => markFailed(event.id, "react");
    if (had) return runAction(() => unreact(event, label), undoWord(label, glyphLabel(label)), undefined, { onFail });
    const content = label === "♥" ? "+" : label;
    const code = label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
    const url = code && Object.hasOwn(s.emojiUrls, label) ? s.emojiUrls[label] : undefined;
    const emoji = code && url ? { shortcode: code, url } : undefined;
    runAction(() => reactTo(event, content, emoji), t("{emoji} を送りました", { emoji: glyphLabel(label) }), undefined, { onFail });
  };

  // 一覧の行は使い回されるので、投稿ごとに作り直す（「まとめて 1 行」を開いた状態を、ほかの投稿に持ち越さない）
  const chips = <ReactionChips key={event.id} look={look} eventId={event.id} items={items} total={s.likes} me={me} onPress={press} />;
  // 「草」が付いた投稿には、草が生える（押されるほど広がる）
  const kusa = Object.hasOwn(s.emojis, KUSA) ? s.emojis[KUSA] : 0;
  if (kusa <= 0) return chips;
  return (
    <View className="gap-[4px]">
      <KusaPatch id={event.id} n={kusa} fresh={Object.hasOwn(s.mine, KUSA) && justReacted(event.id)} />
      {chips}
    </View>
  );
}

/**
 * 返信・リポスト・＋（リアクション）・Zap と、その他のメニュー（Misskey と同じ並びに ⚡ を足したもの）。
 * ＋ は押すと絵文字・スタンプを選ぶ（いくつでも付けられる。付けたものを選ぶと取り消し）。長押しで「よく使う」の先頭（設定で選んだもの）をすぐ送る・取り消す。
 * リアクション済みなら、自分のリアクション（2 つまで）と ＋ を出す。読み取り専用のときは数だけ
 */
export function NoteActions({ event, name }: { event: NDKEvent; name: string }) {
  countRender("NoteActions");
  const s = useNoteStats(event.id);
  const canSign = useCanSign();
  const quick = usePrefs((p) => p.quickReaction);
  const oneTap = usePrefs((p) => p.oneTapZap);
  const look = usePrefs((p) => p.actionStyle);
  const theme = useTheme();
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
  const reactGlyph =
    mine.length > 0 ? (
      <View className="flex-row items-center gap-[2px]">
        {mine.slice(-2).map((l) => (
          <Pending key={l} on={!s.mine[l]?.id}>
            <ReactionGlyph label={glyphLabel(l)} url={Object.hasOwn(s.emojiUrls, l) ? s.emojiUrls[l] : undefined} size={15} />
          </Pending>
        ))}
        <Icon name="plus" size={13} color={plusInk(look, theme)} weight={2.6} />
      </View>
    ) : undefined;

  // すっきりは横に均等に広げ、「⋯」は右端に。ほかの形は詰めて、間を均等にあける（狭い iPhone のスレッドの返信でもはみ出さない）
  return (
    <RollScope.Provider value={event.id}>
    <View
      className="flex-row items-center"
      style={actionRowStyle(look)}
    >
      <Action
        look={look}
        kind="reply"
        icon="reply"
        count={s.replies ? compactNumber(s.replies) : undefined}
        a11y={t("返信 {n}件。返信する", { n: s.replies })}
        onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: event.id } }) : explainReadonly}
      />
      <Action
        look={look}
        kind="repost"
        icon="repost"
        count={s.reposts ? compactNumber(s.reposts) : undefined}
        active={s.repostedByMe}
        bump={s.repostedByMe && justReacted(event.id)}
        pending={s.repostedByMe && !s.myRepostId}
        kick={{ fire: failFire(failed, "repost"), kind: "shake" }}
        a11y={s.repostedByMe ? t("リポスト {n}件、リポスト済み", { n: s.reposts }) : t("リポスト {n}件", { n: s.reposts })}
        onPress={canSign ? () => openRepostMenu(event) : explainReadonly}
      />
      <Action
        look={look}
        kind="react"
        icon="plus"
        glyph={reactGlyph}
        bump={s.likedByMe && justReacted(event.id)}
        count={s.likes ? compactNumber(s.likes) : undefined}
        active={s.likedByMe}
        kick={{ fire: failFire(failed, "react"), kind: "shake" }}
        a11y={
          mine.length > 0
            ? t("リアクション {n}件、{mine} でリアクション済み。押すと絵文字・スタンプを足す・取り消す", { n: s.likes, mine: mine.map(glyphLabel).join(t("・")) })
            : t("リアクション {n}件。押すと絵文字・スタンプを選ぶ、長押しで {quick} をすぐ送る", { n: s.likes, quick: quickShown })
        }
        onPress={canSign ? () => openReactionPicker(event) : explainReadonly}
        onLongPress={canSign ? () => toggleQuickReaction(event) : undefined}
      />
      <Action
        look={look}
        kind="zap"
        icon={s.zappedByMe ? "zap-filled" : "zap"}
        count={s.zapSats ? compactNumber(s.zapSats) : undefined}
        active={s.zappedByMe || s.zapSats > 0}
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
  ].filter((x) => x.n > 0);
  if (items.length === 0) return null;
  return (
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
            <Txt tone="sub" className="text-[13px]">
              <Txt className="text-[13px] font-bold">{formatNumber(x.n)}</Txt> {x.unit}
            </Txt>
          </Pressable>
        ) : (
          <Txt key={x.label} tone="sub" className="text-[13px]">
            <Txt className="text-[13px] font-bold">{formatNumber(x.n)}</Txt> {x.unit}
          </Txt>
        ),
      )}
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
  // スレッドの主役も、デザインの書体（ターミナルは等幅、新聞・和紙は明朝）で読む
  const layoutFont = usePrefs((p) => (focus ? p.postLayout : null));
  const profile = useProfileValue(event.pubkey);
  const name = displayName(profile, event.pubkey);

  if (focus) {
    return (
      <BodyFont.Provider value={designBodyFont(layoutFont)}>
      <ComedyStage id={event.id}>
      <LikeTarget.Provider value={showStats ? event : null}>
      <View className="gap-[10px]">
        <FocusAuthor pubkey={event.pubkey} />
        {hideReplyContext ? null : <ReplyContext event={event} />}
        {/* 件名・書き直し（kind 1010）・橋渡し・via・知らない種類のカード（NoteMain.tsx） */}
        <NoteMain key={event.id} event={event} focus selectable size="lg" />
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
      </LikeTarget.Provider>
      </ComedyStage>
      </BodyFont.Provider>
    );
  }

  // ハリセンを送ったら揺れる・ちゃぶ台返しで消える（ComedyStage。ふだんは何も動かさない）。
  // 写真をダブルタップすると、この投稿にいいね（LikeTarget。操作のボタンを出す投稿だけ）
  return (
    <ComedyStage id={event.id}>
      <LikeTarget.Provider value={showStats ? event : null}>
        <ListBody event={event} name={name} showStats={showStats} hideReplyContext={hideReplyContext} />
      </LikeTarget.Provider>
    </ComedyStage>
  );
}

/** 一覧の 1 件。並べ方は設定 → 投稿の見た目（prefs.postLayout） */
function ListBody({ event, name, showStats, hideReplyContext }: { event: NDKEvent; name: string; showStats: boolean; hideReplyContext?: boolean }) {
  const look = usePrefs((p) => p.postLayout);
  const { colors, light } = useTheme();
  const color = personColor(event.pubkey);
  // 吹き出しの地は、その人の色をうすく混ぜた色（長い投稿の下のぼかしも同じ色にする）
  const bubbleBg = look === "bubble" ? mixColor(colors.panel, color, light ? 0.08 : 0.12) : undefined;
  const content = (
    <>
      {hideReplyContext ? null : <ReplyContext event={event} />}
      {/* 一覧の行は使い回されるので、投稿ごとに作り直す（閲覧注意を開いた状態などを持ち越さない） */}
      <NoteMain key={event.id} event={event} collapse size={look === "marker" || look === "mochi" ? "big" : look === "compact" ? "sm" : "md"} fade={bubbleBg} />
      <NoteExtras event={event} />
    </>
  );
  const stats = showStats ? (
    <View className={look === "mochi" ? "gap-[8px] pt-[4px]" : "gap-[6px] pt-[2px]"}>
      <Reactions event={event} />
      <NoteActions event={event} name={name} />
    </View>
  ) : null;

  // くせのあるデザイン（Sats-OS・ターミナル・新聞・和紙・ネオン・RPG・コミック）は DesignLayouts.tsx
  if (isDesignId(look)) return <DesignBody look={look} event={event} content={content} stats={stats} />;

  if (look === "letter") {
    return (
      <View className="gap-[8px]">
        <LetterHead pubkey={event.pubkey} createdAt={event.created_at} />
        <View
          className="gap-[4px] px-[4px]"
          // 罫線（本文の行の高さ 25 に合わせる）。iPhone で描けないときは、ただの地になる
          style={{ experimental_backgroundImage: `repeating-linear-gradient(to bottom, transparent 0px, transparent 24px, ${colors.line} 24px, ${colors.line} 25px)` }}
        >
          {content}
        </View>
        {stats}
      </View>
    );
  }

  // 左にアイコン、右に名前・本文・操作の 2 列
  const compact = look === "compact";
  const mochi = look === "mochi";
  return (
    <View className="flex-row" style={{ gap: compact ? 8 : mochi ? 11 : GUTTER }}>
      <AvatarLink pubkey={event.pubkey} size={compact ? 34 : mochi ? MOCHI_AVATAR : AVATAR} ring={mochi} />
      <View className="flex-1" style={{ minWidth: 0, gap: compact ? 2 : 4 }}>
        <NameLine pubkey={event.pubkey} createdAt={event.created_at} look={look} />
        {look === "bubble" ? (
          <View
            className="gap-[6px] px-[12px] py-[8px]"
            style={{ backgroundColor: bubbleBg, borderRadius: 16, borderTopLeftRadius: 4, borderWidth: 1.5, borderColor: withAlpha(color, light ? 0.35 : 0.45) }}
          >
            {content}
          </View>
        ) : (
          content
        )}
        {stats}
      </View>
    </View>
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
    if (inner) watchStats([inner.id], me);
  }, [inner, me]);

  // 「読み込み中…」のあとに届いた元の投稿は、ふわっと入れ替える（Enter の fade）。はじめから手元にあったもの（行の使い回し・
  // スクロールで戻ってきた行）は動かさない。行は使い回されるので、リポストが替わったら決め直す
  const [load, setLoad] = useState({ id: repost.id, waited: !inner });
  if (load.id !== repost.id) setLoad({ id: repost.id, waited: !inner });
  const waited = load.id === repost.id ? load.waited : !inner;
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
  return (
    <RepostLayout
      reposters={reposters.length > 0 ? reposters : [repost.pubkey]}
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
  const look = usePrefs((p) => p.repostStyle);
  return (
    <View className={look === "nested" ? "gap-[8px]" : "gap-[6px]"}>
      <RepostHead look={look} reposters={reposters} author={author} createdAt={createdAt} targetId={targetId} />
      {/* 中身は枠の外の投稿と同じ並べ方にする（Sats-OS の題の帯・RPG の名前の札を、枠に合わせない） */}
      <FrameKindReset>
        {look === "nested" ? <View className="rounded-[14px] border-[1.5px] border-line bg-panel px-[10px] pb-[4px] pt-[10px]">{children}</View> : children}
      </FrameKindReset>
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
    const hot = useHot(event);
    const layout = usePrefs((p) => p.postLayout);
    const compact = layout === "compact";
    // 枠（PostFrame）の中なら、押すとカードごと沈み、長押しのあいだはゆっくり沈み続ける
    const framePress = useFramePress();
    const radius = framePress?.round ? MOCHI_RADIUS - 2 : (framePress?.radius ?? 0);
    // 行そのものが押せる（スレッドを開く）ときは、スクリーンリーダーに「誰の・いつの投稿」かを伝える
    const pressable = !repost && !focus;
    // 新聞（号外）・RPG（！）は、のろし中の印を並べ方の中に自分で描く
    const showHot = hot && !repost && !focus && !(isDesignId(layout) && OWN_HOT.includes(layout));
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
        className={`px-[16px] ${compact ? "pb-[5px] pt-[9px]" : "pb-[8px] pt-[13px]"} ${selected ? "bg-soft" : highlight ? "bg-chip" : ""}`}
        style={[
          radius ? { borderRadius: radius } : null,
          showHot
            ? {
                // おもちのカードは角が丸いので、左の線は引かずに淡い地だけ
                ...(framePress?.round || radius > 0 ? null : { borderLeftWidth: 3, borderLeftColor: colors.accent }),
                experimental_backgroundImage: `linear-gradient(90deg, ${colors.soft}, transparent 65%)`,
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
          <View className="mb-[6px] flex-row items-center gap-[6px]" style={{ paddingLeft: compact ? 42 : layout === "letter" ? 0 : layout === "mochi" ? MOCHI_AVATAR + 11 : isDesignId(layout) ? DESIGN_HOT_INDENT[layout] : AVATAR + GUTTER }}>
            <View className="rounded-full bg-soft px-[9px] py-[2px]">
              <Txt tone="accent" className="text-[11.5px] font-bold">
                {t("のろし中")} · <HotCount id={event.id} /> {t("件の反応")}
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
