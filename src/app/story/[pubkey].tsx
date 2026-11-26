// けむり（ストーリー）を見る画面。Instagram と同じ動き：
//   - 1 人のけむりを古い順に送り、終わったら次の人のけむりへ。左を押すと戻る、右を押すと次へ。
//     写真は 6 秒、文字だけのものは文の長さに合わせて長く（storyTiming.ts）。写真を読み終わるまでは時間を進めない。
//     上の棒は UI のスレッドで動かす（Reanimated。JS で 10 回/秒描き直していたのでカクついていた）
//   - 押しているあいだは止める（まわりの表示も隠す）。下へはらうと小さくなって閉じる、横にはらうと次・前の人へ（すべって入れ替わる）、
//     上へはらうと返事の欄（自分のけむりは見た人の一覧）。次の写真・次の人の写真は先に読んでおく
//   - みんなの Kemuri（コメントをみんなに）：下の欄は「コメントする…」で、公開のコメント（NIP-22）。♥・絵文字は公開のリアクション（kind 7）。
//     コメントの一覧は下から出す（StoryComments.tsx）。見ているあいだに届いたコメントは左下へふわっと流れる
//   - 「自分にだけ」・親しい友達だけの Kemuri：下の欄は「メッセージを送る…」で、今までどおり DM（NIP-17）。♥・絵文字は本人にだけ封をして届く。
//     返事の欄を押すと、すぐ送れる絵文字の並びも出る。ダブルタップ・♥ で大きなハート
//   - ステッカーは押して答えられる（StickerActions.tsx）。答えを打っている・ステッカーを触っているあいだは止める
//   - 動画の Kemuri は動画の長さで進み、押しているあいだ止める。右上で音のオン・オフ
//     フォローの人のふつうの写真つき投稿から来たけむりは、元の投稿に ♥・返信・「投稿を開く」
//   - 自分のけむり：残りの時間・見た人・見せた人（封をして届けたもの）・消す・もう 1 つ上げる。
//     「アクティビティ」（StoryInsights.tsx）で、見た人・リアクション・コメント・ステッカーの結果
//   - ほかの人のけむり：⋯ からミュート。見たことは、上げた人にだけ知らせる（sendStoryView。設定でオフにできる）
import { countRender } from "@/nostr/diagnostics";
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { nip19 } from "nostr-tools";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, PanResponder, Platform, Pressable, TextInput, View } from "react-native";
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue } from "react-native-reanimated";

import { Avatar } from "@/components/Avatar";
import { FxOnce, Kick } from "@/components/Flair";
import { Icon } from "@/components/icons/Icon";
import { openSheet, useSheetOpen } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { openPeopleSheet } from "@/components/story/PeopleSheet";
import { SPRING } from "@/components/motion";
import { InteractiveSticker, QuestionBox, type StickerHandlers } from "@/components/story/StickerActions";
import { StoryBody } from "@/components/story/StoryBody";
import { CommentsPanel, CommentStream } from "@/components/story/StoryComments";
import { StoryInsights, type InsightTab } from "@/components/story/StoryInsights";
import { prefetchStories, storyDuration } from "@/components/story/storyTiming";
import { Txt } from "@/components/Txt";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useWindowInsets } from "@/hooks/useWindowInsets";
import { useScreenWebKeys } from "@/hooks/useWebKeys";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { useOverlayOpen } from "@/lib/overlay";
import { quietLongPress } from "@/lib/pressableStyleFix";
import { displayName, relativeTime, snippet } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { sendDm } from "@/nostr/dm/store";
import { usePreloadProfiles } from "@/nostr/directory";
import { useNote } from "@/nostr/eventCache";
import { useNoteStats, watchStats } from "@/nostr/stats";
import { explainReadonly, runAction, toggleQuickReaction } from "@/components/note/noteMenu";
import { commentOnStory, reactToStory, useStoryComments, useStoryReactions } from "@/nostr/storyComments";
import type { StorySticker } from "@/nostr/storyStickers";
import { canReshare, deleteStory, markStorySeen, sendStoryView, setStoryMuted, useStories, useStoryRings, useStoryViewers, type Story } from "@/nostr/stories";
// Amethyst・細かい動き（書く）：秘密鍵（nsec1…）を書いたまま送らない
import { stopIfSecret } from "@/lib/secretGuard";
import { createTapGate, DOUBLE_TAP_MS } from "@/lib/tapGesture";
import { armedAt, commits, exitDuration, rubberBand, springVelocity } from "@/lib/gesturePhysics";
import { t } from "@/i18n";
import { ACTION_COLORS } from "@/theme/postLook";

/** 下へこれだけはらうと閉じる */
const STORY_CLOSE_AT = 110;
/** 横（次・前の人）・上（返事の欄）へこれだけはらうと決まる */
const STORY_TURN_AT = 60;

/** 返事の欄を押したときに出す、すぐ送れる絵文字 */
const QUICK_REACTIONS = ["🔥", "😂", "😮", "😢", "👏", "😍"];

/** はらった時刻を覚える（手の動きの知らせの中で呼ぶ） */
function markPanned(ref: { current: number }) {
  ref.current = Date.now();
}

/** 消えるまでの残り（「あと 5 時間」） */
function timeLeft(expires: number): string {
  const left = expires - Math.floor(Date.now() / 1000);
  if (left <= 0) return t("まもなく消える");
  return left >= 3600 ? t("あと {h} 時間", { h: Math.floor(left / 3600) }) : t("あと {m} 分", { m: Math.max(1, Math.ceil(left / 60)) });
}

/** 自分のけむりの下の段：見た人・リアクションとコメント・見せた人・もう 1 つ上げる。押すとアクティビティ（StoryInsights）を開く */
function OwnBar({ story, viewers, reactions, comments, onOpen }: { story: Story; viewers: number; reactions: number; comments: number; onOpen: (tab: InsightTab) => void }) {
  // 一覧を開いたときに名前で出せるよう、先に読んでおく
  const viewerList = useStoryViewers(story.id);
  usePreloadProfiles(useMemo(() => [...viewerList.map((v) => v.pubkey), ...(story.to ?? [])].slice(0, 100), [viewerList, story.to]));
  const pill = "h-[42px] flex-row items-center gap-[6px] rounded-full px-[14px]";
  const pillStyle = { borderWidth: 1.5, borderColor: "rgba(255,255,255,0.45)" };
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={t("見た人 {n} 人", { n: viewers })} onPress={() => onOpen("viewers")} className={pill} style={pillStyle}>
        <Icon name="eye" size={19} color="#fff" />
        <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
          {viewers}
        </Txt>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("リアクション {r} 件・コメント {c} 件", { r: reactions, c: comments })}
        onPress={() => onOpen(reactions === 0 && comments > 0 ? "comments" : "reactions")}
        className={pill}
        style={pillStyle}
      >
        <Icon name="heart" size={18} color="#fff" />
        <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
          {reactions}
        </Txt>
        <Icon name="reply" size={17} color="#fff" />
        <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
          {comments}
        </Txt>
      </Pressable>
      {story.to && story.to.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("見せた人 {n} 人", { n: story.to.length })}
          onPress={() => openPeopleSheet(t("見せた人（{n} 人）", { n: story.to?.length ?? 0 }), (story.to ?? []).map((pubkey) => ({ pubkey })), "")}
          className={pill}
          style={pillStyle}
        >
          <Icon name={story.audience === "chosen" ? "user-plus" : "heart"} size={18} color="#fff" />
          <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
            {t("{n} 人に", { n: story.to.length })}
          </Txt>
        </Pressable>
      ) : null}
      <View className="flex-1" />
      <Pressable accessibilityRole="button" accessibilityLabel={t("もう 1 つ Kemuri を上げる")} onPress={() => router.push("/story-new")} className="h-[42px] w-[42px] items-center justify-center rounded-full" style={pillStyle}>
        <Icon name="plus" size={18} color="#fff" />
      </Pressable>
    </>
  );
}

/** 上の棒の 1 本。いま見ているものは progress（0〜1）で UI のスレッドから伸ばす（React は描き直さない） */
function Segment({ state, progress }: { state: "done" | "current" | "todo"; progress: SharedValue<number> }) {
  const fill = useAnimatedStyle(() => ({ transform: [{ scaleX: state === "done" ? 1 : state === "todo" ? 0 : progress.value }] }));
  return (
    <View style={{ height: 3, flex: 1, overflow: "hidden", borderRadius: 2, backgroundColor: "rgba(255,255,255,0.3)" }}>
      <Animated.View style={[{ height: "100%", width: "100%", borderRadius: 2, backgroundColor: "#fff", transformOrigin: "left" }, fill]} />
    </View>
  );
}

function Progress({ count, index, progress }: { count: number; index: number; progress: SharedValue<number> }) {
  return (
    <View className="flex-row gap-[4px] px-[10px]" accessibilityLabel={t("Kemuri の進み {i}/{n}", { i: index + 1, n: count })}>
      {Array.from({ length: count }, (_, i) => (
        <Segment key={i} state={i < index ? "done" : i === index ? "current" : "todo"} progress={progress} />
      ))}
    </View>
  );
}

/** 投稿から来たけむりの下の段：元の投稿に ♥・返信・「投稿を開く」 */
function NoteActions({ noteId, mine }: { noteId: string; mine: boolean }) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const event = useNote(noteId);
  const liked = useNoteStats(noteId).likedByMe;
  useEffect(() => {
    // 投稿が届いたら投稿ごと渡す（Zap の受け取った人を確かめる）
    watchStats([event ?? noteId], me);
  }, [noteId, me, event]);
  const pill = "h-[42px] flex-row items-center gap-[6px] rounded-full px-[16px]";
  const pillStyle = { borderWidth: 1.5, borderColor: "rgba(255,255,255,0.45)" };
  return (
    <>
      {mine ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={liked ? t("いいね済み。押すと取り消し") : t("この投稿にいいね")}
          onPress={() => {
            if (!canSign) return explainReadonly();
            if (event) toggleQuickReaction(event);
          }}
          className={pill}
          style={pillStyle}
        >
          <Icon name={liked ? "heart-filled" : "heart"} size={20} color="#fff" />
          <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
            {liked ? t("いいね済み") : t("いいね")}
          </Txt>
        </Pressable>
      )}
      {mine ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("この投稿に返信")}
          onPress={() => (canSign ? router.push(`/compose?reply=${noteId}`) : explainReadonly())}
          className={pill}
          style={pillStyle}
        >
          <Icon name="reply" size={19} color="#fff" />
          <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
            {t("返信")}
          </Txt>
        </Pressable>
      )}
      <View className="flex-1" />
      <Pressable accessibilityRole="link" accessibilityLabel={t("投稿を開く")} onPress={() => router.push(`/thread/${noteId}`)} className={pill} style={pillStyle}>
        <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
          {t("投稿を開く")}
        </Txt>
        <Icon name="chevron-right" size={16} color="#fff" />
      </Pressable>
    </>
  );
}

export default function StoryScreen() {
  countRender("StoryScreen");
  const { pubkey = "" } = useLocalSearchParams<{ pubkey: string }>();
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const people = useMemo(() => new Set([...(me ? [me] : []), ...follows, pubkey]), [me, follows, pubkey]);
  const rings = useStoryRings(people);
  // 送る順番（ホームの列と同じ）。見ているうちに「見た」の人が後ろへ動いても順番が変わらないよう、最初に決めたものを使う
  const [order, setOrder] = useState<string[]>([]);
  if (order.length === 0 && rings.length > 0) setOrder(rings.map((r) => r.pubkey));
  const at = order.indexOf(pubkey);
  // 次・前の人へ移ったとき、どちらからすべって入るか
  const [enter, setEnter] = useState(0);
  const go = (d: 1 | -1) => {
    const next = at >= 0 ? order[at + d] : undefined;
    if (!next || !rings.some((r) => r.pubkey === next)) {
      if (d === 1) goBack();
      return false;
    }
    setEnter(d);
    router.setParams({ pubkey: next });
    return true;
  };
  // 次の人の最初のけむり（まだ見ていないもの）の写真を先に読んでおく
  const nextRing = at >= 0 ? rings.find((r) => r.pubkey === order[at + 1]) : undefined;
  const seen = useStories((s) => s.seen);
  useEffect(() => {
    if (nextRing) prefetchStories([nextRing.stories.find((s) => !seen[s.id]) ?? nextRing.stories[0]]);
  }, [nextRing, seen]);
  return <StoryPerson key={pubkey} pubkey={pubkey} enter={enter} onNextPerson={() => go(1)} onPrevPerson={() => go(-1)} />;
}

/** 動画の音を消したか（見る画面を閉じても、次に開いたときまで覚えておく） */
let videoSoundOff = false;

function StoryPerson({
  pubkey,
  enter,
  onNextPerson,
  onPrevPerson,
}: {
  pubkey: string;
  /** すべって入る向き（1：右から・-1：左から・0：そのまま） */
  enter: number;
  onNextPerson: () => boolean;
  onPrevPerson: () => boolean;
}) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  // 全画面で開くので、画面全体の余白（10-110 章）
  const insets = useWindowInsets();
  const profile = useProfileValue(pubkey);
  const only = useMemo(() => new Set([pubkey]), [pubkey]);
  // けむりをミュートした人でも、開いたときは見せる
  const ring = useStoryRings(only, true).find((r) => r.pubkey === pubkey);
  const storyMuted = useStories((s) => Object.hasOwn(s.muted, pubkey));
  const sheetOpen = useSheetOpen();
  const stories = useMemo(() => ring?.stories ?? [], [ring]);
  // 開いたときは、まだ見ていない最初のけむりから
  const seen = useStories((s) => s.seen);
  const [index, setIndex] = useState<number | null>(null);
  if (index === null && stories.length > 0) {
    const k = stories.findIndex((s) => !seen[s.id]);
    setIndex(k >= 0 ? k : 0);
  }
  const i = Math.min(index ?? 0, Math.max(0, stories.length - 1));
  const story = stories[i];
  // 見せられるようになったけむり（写真を読み終わったもの）の id。読み込み中は時間を進めない
  const [ready, setReady] = useState<string | null>(null);
  const isReady = !!story && ready === story.id;
  const [typing, setTyping] = useState(false);
  const [held, setHeld] = useState(false);
  // 押しているあいだ止めるだけの長押しなので、長押しの「ゴツッ」は返さない
  const hold = quietLongPress(() => setHeld(true));
  const [reply, setReply] = useState("");
  const replyRef = useRef(reply);
  useEffect(() => {
    replyRef.current = reply;
  });
  const [sending, setSending] = useState(false);
  // 下から出すパネル（みんなのコメント・自分の Kemuri のアクティビティ）と、質問に答える箱
  const [panel, setPanel] = useState<null | { kind: "comments" } | { kind: "insights"; tab: InsightTab }>(null);
  const [asking, setAsking] = useState<Extract<StorySticker, { type: "question" }> | null>(null);
  // ステッカーを触っている・リンクを確かめているあいだ
  const [stickerHold, setStickerHold] = useState(false);
  const grabRef = useRef(false);
  // パネル・質問の箱を開いているあいだ、Esc（パソコン）で Kemuri ごと閉じない（Esc はパネルを閉じる）
  useOverlayOpen(!!panel || !!asking);
  const [soundOff, setSoundOff] = useState(videoSoundOff);
  // ほかの画面（プロフィール・返信・投稿）を上に開いているあいだも止める。止めないと、見ていないけむりを「見た」と送り、
  // 6 秒たつと上に開いた画面まで閉じていた
  const focused = useIsFocused();
  const paused = typing || sending || held || sheetOpen || !focused || !!panel || !!asking || stickerHold;
  const replyInput = useRef<TextInput>(null);
  // 返事を打つあいだ、欄と絵文字の並びがキーボードに隠れないよう下をあける
  const keyboard = useKeyboardInset();
  const mine = pubkey === me;
  // みんなに見せるコメント（公開の NIP-22・kind 7）か、本人にだけ（DM・封をしたリアクション）か
  const publicComments = !!story && !story.close && !story.note && story.comments !== "author";
  const target = story && !story.note ? story : null;
  const comments = useStoryComments(target);
  const reactions = useStoryReactions(target);
  const viewers = useStoryViewers(mine ? story?.id : undefined);
  const liked = reactions.mine.includes("❤️") || reactions.mine.includes("+");
  const [heartKick, setHeartKick] = useState(0);
  const [hearts, setHearts] = useState<number[]>([]);

  const next = () => {
    if (i + 1 < stories.length) setIndex(i + 1);
    else onNextPerson();
  };
  const prev = () => {
    if (i === 0 && onPrevPerson()) return;
    setIndex(Math.max(0, i - 1));
  };

  // 見せられるようになってから「見た」にする（読み込み中に次へ送ったものは数えない）
  useEffect(() => {
    if (!story || !isReady) return;
    markStorySeen(story.id);
    if (!mine) sendStoryView(story);
  }, [story, isReady, mine]);

  // 次のけむりの写真を先に読んでおく（押したときにすぐ出るように）
  useEffect(() => {
    prefetchStories([stories[i + 1], stories[i + 2]]);
  }, [stories, i]);

  // 写真が読めないまま止まり続けないよう、10 秒たったら進める
  useEffect(() => {
    if (!story || isReady) return;
    const t = setTimeout(() => setReady(story.id), 10_000);
    return () => clearTimeout(t);
  }, [story, isReady]);

  // Kemuri を替えたら、パネル・質問の箱は閉じる
  const storyKey = story?.id;
  const [shownKey, setShownKey] = useState(storyKey);
  if (shownKey !== storyKey) {
    setShownKey(storyKey);
    setAsking(null);
    setStickerHold(false);
    if (panel?.kind === "comments") setPanel(null);
  }

  const nextRef = useRef(next);
  const prevRef = useRef(prev);
  useEffect(() => {
    nextRef.current = next;
    prevRef.current = prev;
  });

  // 上の棒と時間：UI のスレッドで progress を 0 → 1 に伸ばし、伸びきったら次へ。
  // 止めたら（押している・返事を打っている・上に画面がある）その位置で止め、続きから伸ばす
  const progress = useSharedValue(0);
  const storyId = story?.id;
  const advance = (id: string) => {
    if (id === storyId) nextRef.current();
  };
  const advanceRef = useRef(advance);
  useEffect(() => {
    advanceRef.current = advance;
  });
  const onFinished = (id: string) => advanceRef.current(id);
  useEffect(() => {
    cancelAnimation(progress);
    progress.set(0);
  }, [storyId, progress]);
  const duration = story ? storyDuration(story) : 6000;
  useEffect(() => {
    if (!storyId || paused || !isReady) {
      cancelAnimation(progress);
      return;
    }
    const left = Math.max(60, duration * (1 - progress.get()));
    progress.set(
      withTiming(1, { duration: left, easing: Easing.linear }, (finished) => {
        if (finished) runOnJS(onFinished)(storyId);
      }),
    );
    return () => cancelAnimation(progress);
  }, [storyId, paused, isReady, duration, progress]);

  // はらう動き：下へ → 小さくなって閉じる、横へ → 次・前の人、上へ → 返事の欄（自分のけむりはアクティビティ）
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  // 次・前の人へ移ってきたときは、その向きからすべって入る
  const slide = useSharedValue(enter * 90);
  useEffect(() => {
    slide.set(withTiming(0, { duration: 240, easing: Easing.out(Easing.cubic) }));
  }, [slide]);
  const personRef = useRef({ onNextPerson, onPrevPerson });
  useEffect(() => {
    personRef.current = { onNextPerson, onPrevPerson };
  });
  const swipeUpRef = useRef<() => void>(() => {});
  // パネル・質問の箱を開いている・スライダーを触っているあいだは、はらう動きにしない（中の一覧のスクロールを奪わない）
  const blockPan = useRef(false);
  useEffect(() => {
    blockPan.current = !!panel || !!asking;
  });
  // はらったすぐあとの「押した」は数えない（Web 版では、はらったあとに前・次の Pressable の押す知らせも届き、2 つ進んでいた）。
  // iPhone・Android は、はらう動きが Pressable の押すを取り消すので要らない（窓があると、はらってすぐの次の押しを捨てていた）
  const pannedAt = useRef(0);
  // ダブルタップ：1 回目を離してから DOUBLE_TAP_MS のうちに 2 回目が触れたらハート。1 回だけなら少し待ってから前・次へ
  // （2 回目かどうかは触れた時刻で決める。lib/tapGesture.ts）
  const [tapGate] = useState(() => createTapGate(DOUBLE_TAP_MS));
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (tapTimer.current) clearTimeout(tapTimer.current);
    },
    [],
  );
  const canDouble = !!story && !mine && !story.note && canSign;
  const likeRef = useRef<(big: boolean) => void>(() => {});
  const tapZoneIn = () => {
    if (!canDouble) return;
    if (tapGate.pressIn(Date.now()) && tapTimer.current) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
    }
  };
  const tapZone = (side: "prev" | "next") => {
    const fn = side === "prev" ? prev : next;
    if (Platform.OS === "web" && Date.now() - pannedAt.current < 400) return;
    if (!canDouble) return fn();
    if (tapGate.press(Date.now()) === "double") {
      if (tapTimer.current) clearTimeout(tapTimer.current);
      tapTimer.current = null;
      likeRef.current(true);
      return;
    }
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => {
      tapTimer.current = null;
      tapGate.settle();
      fn();
    }, DOUBLE_TAP_MS);
  };
  // はらって、閉じる・次の人へ・前の人へ・返事の欄の境目を越えた瞬間に「コトッ」（戻ったらもう一度越えたときに）
  const crossed = useRef<"close" | "next" | "prev" | "up" | null>(null);
  const crossAt = (g: { dx: number; dy: number }) => {
    const vertical = Math.abs(g.dy) > Math.abs(g.dx);
    // いま越えている境目は、少し手前まで戻るまで外さない（境目の上で指がふるえても鳴らし直さない）
    const c = crossed.current;
    const at = (kind: typeof c, d: number, threshold: number) => d > 0 && armedAt(c === kind, d, threshold);
    const now = vertical
      ? at("close", g.dy, STORY_CLOSE_AT)
        ? "close"
        : at("up", -g.dy, STORY_TURN_AT)
          ? "up"
          : null
      : at("next", -g.dx, STORY_TURN_AT)
        ? "next"
        : at("prev", g.dx, STORY_TURN_AT)
          ? "prev"
          : null;
    if (now !== crossed.current) {
      crossed.current = now;
      if (now) feedback.snap();
    }
  };
  useEffect(() => {
    swipeUpRef.current = () => {
      if (mine) setPanel({ kind: "insights", tab: "viewers" });
      else if (!story?.note) replyInput.current?.focus();
    };
  });
  const pan = useMemo(
    () =>
      // 手の動きのときだけ ref を読む（描くときには読まない）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        // 前・次を押す場所（Pressable）が先に受け取っていても、指が動いたら引き取る（capture。でないと Web 版ではらえなかった）
        onMoveShouldSetPanResponderCapture: (_, g) => !blockPan.current && !grabRef.current && (Math.abs(g.dx) > 12 || Math.abs(g.dy) > 12),
        onPanResponderGrant: () => {
          markPanned(pannedAt);
          setHeld(true);
        },
        onPanResponderMove: (_, g) => {
          markPanned(pannedAt);
          crossAt(g);
          if (Math.abs(g.dy) > Math.abs(g.dx)) {
            // 下へは指についてくる。上へはゴムのように少しだけ（返事の欄を出す合図）
            dragY.set(g.dy > 0 ? g.dy : rubberBand(g.dy, 70, 0.3));
            dragX.set(0);
          } else {
            // 横へは半分の重さで、遠くへ引くほど重くついてくる
            dragX.set(rubberBand(g.dx, 160, 0.5));
            dragY.set(0);
          }
        },
        onPanResponderRelease: (_, g) => {
          markPanned(pannedAt);
          setHeld(false);
          // はじいて境目の手前で決まったときは、ここで「コトッ」を返す（越えていれば、もう返している）
          const felt = crossed.current !== null;
          crossed.current = null;
          const go = (fn: () => void) => {
            if (!felt) feedback.snap();
            fn();
          };
          const vertical = Math.abs(g.dy) > Math.abs(g.dx);
          // 指をはじいた速さから止まるはずの位置を出して決める（短く速くはらっても決まり、逆へはじき戻したら戻る）
          if (vertical && g.dy > 0 && commits(g.dy, g.vy, STORY_CLOSE_AT, 30)) {
            if (!felt) feedback.snap();
            // 小さくなりながら、指の速さのまま下へ抜けて閉じる
            dragY.set(
              withTiming(900, { duration: exitDuration(900 - g.dy, g.vy, 140, 260), easing: Easing.out(Easing.quad) }, (done) => {
                if (done) runOnJS(goBack)();
              }),
            );
            return;
          }
          // 離したときの速さを引き継いで戻る（横は半分の重さで動いていたので、速さも半分）
          dragY.set(withSpring(0, { ...SPRING.settle, velocity: vertical ? springVelocity(g.vy, g.dy > 0 ? 1 : 0.3) : 0 }));
          dragX.set(withSpring(0, { ...SPRING.settle, velocity: vertical ? 0 : springVelocity(g.vx, 0.5) }));
          if (vertical) {
            if (g.dy < 0 && commits(g.dy, g.vy, STORY_TURN_AT, 30)) go(() => swipeUpRef.current());
            return;
          }
          if (g.dx < 0 && commits(g.dx, g.vx, STORY_TURN_AT, 30)) go(() => personRef.current.onNextPerson());
          else if (g.dx > 0 && commits(g.dx, g.vx, STORY_TURN_AT, 30)) go(() => personRef.current.onPrevPerson());
        },
        onPanResponderTerminate: () => {
          setHeld(false);
          crossed.current = null;
          dragY.set(withSpring(0, SPRING.settle));
          dragX.set(withSpring(0, SPRING.settle));
        },
      }),
    [dragX, dragY],
  );
  const cardStyle = useAnimatedStyle(() => {
    const down = Math.max(0, dragY.value);
    return {
      transform: [{ translateX: dragX.value + slide.value }, { translateY: dragY.value }, { scale: 1 - Math.min(down, 600) / 1500 }],
      borderRadius: Math.min(down / 3, 28),
      opacity: 1 - Math.min(down, 500) / 900 - Math.abs(slide.value) / 300,
    };
  });

  // ♥：押すたびに弾み、big なら真ん中に大きなハート。まだ付けていなければリアクションを送る（みんなの Kemuri は公開、ほかは本人にだけ）
  useEffect(() => {
    likeRef.current = (big: boolean) => {
      if (!story || story.note || mine) return;
      if (!canSign) return explainReadonly();
      feedback.pop(true);
      setHeartKick((n) => n + 1);
      if (big) setHearts((h) => [...h.slice(-2), Date.now()]);
      if (liked) return;
      runAction(() => reactToStory(story, "❤️"), null);
    };
  });

  // パソコンでは ← → で前・次、スペースで止める
  useScreenWebKeys((e) => {
    if (panel || asking) {
      if (e.key === "Escape") return setPanel(null), setAsking(null), true;
      return;
    }
    if (e.key === "ArrowRight") return nextRef.current(), true;
    if (e.key === "ArrowLeft") return prevRef.current(), true;
    if (e.key === " ") return setHeld((h) => !h), true;
  });

  if (!story)
    return (
      <View className="flex-1 items-center justify-center gap-[12px] bg-black">
        {focused ? <StatusBar style="light" /> : null}
        <Txt style={{ color: "#fff" }}>{t("Kemuri は消えました")}</Txt>
        <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} onPress={goBack} className="rounded-full bg-accent px-[16px] py-[8px]">
          <Txt tone="panel" className="font-bold">
            {t("閉じる")}
          </Txt>
        </Pressable>
      </View>
    );

  const send = async (text: string) => {
    if (!canSign) {
      toast(publicComments ? t("コメントは署名方式でログインすると送れます") : t("返事は署名方式でログインすると送れます"), "error");
      return;
    }
    // 秘密鍵（nsec1…）が入っていたら送らずに、わけを出す（Amethyst・細かい動き（書く））
    if (stopIfSecret(text)) return;
    setSending(true);
    try {
      if (publicComments) {
        // みんなの Kemuri：だれでも読める公開のコメント
        await commentOnStory(story, text);
        feedback.sent();
        toast(t("コメントしました"));
      } else {
        // 相手に届く文（ネットワークに出すものなので、画面の言葉では変えない）
        const quote = story.text ? `「${snippet(story.text, 24)}」` : "（写真）"; // i18n-ignore
        await sendDm(pubkey, `Kemuri${quote}へ：${text}`); // i18n-ignore
        feedback.sent();
        toast(t("DM で返事を送りました"));
      }
      setReply("");
      setTyping(false);
      // iPhone は絵文字のボタンを押しても入力欄から外れないので、送ったらキーボードをしまう
      Keyboard.dismiss();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setSending(false);
    }
  };

  // すぐ送れる絵文字：リアクションとして送る（みんなの Kemuri は公開、ほかは本人にだけ）
  const sendEmoji = (emoji: string) => {
    if (!canSign) return explainReadonly();
    feedback.pop(true);
    if (emoji === "❤️") setHeartKick((n) => n + 1);
    setTyping(false);
    Keyboard.dismiss();
    runAction(() => reactToStory(story, emoji), publicComments ? t("{emoji} を付けました", { emoji }) : t("{emoji} を送りました", { emoji }));
  };

  const remove = () =>
    Alert.alert(t("この Kemuri を消しますか？"), story.close ? undefined : t("消す依頼を送ります。リレーによっては残ることがあります。"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("消す"),
        style: "destructive",
        onPress: async () => {
          try {
            await deleteStory(story);
            toast(t("Kemuri を消しました"));
            if (stories.length <= 1) goBack();
          } catch (e) {
            toast(e instanceof Error ? e.message : String(e), "error");
          }
        },
      },
    ]);

  const more = () => {
    const name = displayName(profile, pubkey);
    if (mine) {
      openSheet({
        title: t("あなたの Kemuri"),
        items: [
          { label: t("見た人・リアクションを見る"), icon: "eye", onPress: () => setPanel({ kind: "insights", tab: "viewers" }) },
          { label: t("Kemuri の記録"), icon: "clock", onPress: () => router.push("/story-archive") },
          ...(story.note ? [] : [{ label: t("この Kemuri を消す"), icon: "trash" as const, tone: "hot" as const, onPress: remove }]),
        ],
      });
      return;
    }
    openSheet({
      title: name,
      items: [
        { label: t("{name} のプロフィール", { name }), icon: "user", onPress: () => router.push(`/user/${pubkey}`) },
        {
          label: storyMuted ? t("{name} の Kemuri のミュートを解除", { name }) : t("{name} の Kemuri をミュート", { name }),
          icon: storyMuted ? "eye" : "eye-off",
          hint: storyMuted ? undefined : t("ホームの Kemuri の列に出なくなります（フォローはそのまま）"),
          onPress: () => {
            setStoryMuted(pubkey, !storyMuted);
            toast(storyMuted ? t("Kemuri のミュートを解除しました") : t("Kemuri をミュートしました"));
          },
        },
      ],
    });
  };

  // 押しているあいだは、まわりの表示を隠して写真だけを見せる
  const chrome = { opacity: held ? 0 : 1 };
  // 公開のけむり・投稿から来たけむりは、DM でほかの人に送れる（Instagram の紙飛行機）
  const shareable = !story.close;
  // みんなに上げたほかの人の Kemuri は、自分の Kemuri に載せられる（Instagram の「ストーリーズに追加」）
  const reshareable = canReshare(story, me);
  const reshare = () => {
    if (!canSign) return explainReadonly();
    router.push({ pathname: "/story-reshare", params: { id: story.id } });
  };
  const shareToDm = () => {
    if (!canSign) return explainReadonly();
    const id = story.note ?? story.id;
    router.push({ pathname: "/dm-share", params: { note: id, ref: nip19.neventEncode({ id, author: pubkey }), author: pubkey } });
  };
  const handlers: StickerHandlers = {
    story,
    mine,
    canSign,
    onHold: setStickerHold,
    onGrab: (on) => {
      grabRef.current = on;
    },
    onAsk: setAsking,
    onShowResults: () => setPanel({ kind: "insights", tab: "results" }),
  };
  const panelBottom = insets.bottom + keyboard;
  const viewerEmoji = (pk: string) => reactions.recent.find((r) => r.pubkey === pk)?.content;

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      {/* Animated.View には className（NativeWind）が効かないので、広がり・地の色も style で付ける（効かないと画面が 125px に縮んでいた） */}
      <Animated.View
        style={[{ flex: 1, backgroundColor: "#000", overflow: "hidden", paddingTop: insets.top + 6, paddingBottom: insets.bottom + (panel || asking ? 0 : keyboard) }, cardStyle]}
        accessibilityLabel="Kemuri"
        {...pan.panHandlers}
      >
        {/* 黒い地の上なので、明るいテーマでもステータスバー（時刻・電池）は白で描く（上に開いた画面では元に戻す） */}
        {focused ? <StatusBar style="light" /> : null}
        <View style={chrome}>
          <Progress count={stories.length} index={i} progress={progress} />
          <View className="flex-row items-center gap-[10px] px-[12px] py-[10px]">
            <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィール", { name: displayName(profile, pubkey) })} onPress={() => router.push(`/user/${pubkey}`)}>
              <Avatar pubkey={pubkey} size={34} />
            </Pressable>
            <View className="flex-1">
              <Txt className="text-[14px] font-bold" style={{ color: "#fff" }} numberOfLines={1}>
                {mine ? t("あなた") : displayName(profile, pubkey)}
              </Txt>
              <Txt className="text-[11.5px]" style={{ color: "rgba(255,255,255,0.75)" }} numberOfLines={1}>
                {relativeTime(story.createdAt)}
                {mine ? ` · ${timeLeft(story.expires)}` : ""}
                {story.audience === "chosen" ? t(" · 選んだ人だけ") : story.close ? t(" · 親しい友達だけ") : story.note ? t(" · 写真の投稿") : ""}
              </Txt>
            </View>
            {story.video ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={soundOff ? t("音を出す") : t("音を消す")}
                hitSlop={8}
                onPress={() => {
                  videoSoundOff = !soundOff;
                  setSoundOff(!soundOff);
                }}
                className="p-[6px]"
              >
                <Txt maxFontSizeMultiplier={1} className="text-[18px] leading-[22px]">
                  {soundOff ? "🔇" : "🔊"}
                </Txt>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel={t("そのほかの操作")} hitSlop={8} onPress={more} className="p-[6px]">
              <Icon name="more" size={20} color="#fff" />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} hitSlop={8} onPress={goBack} className="p-[6px]">
              <Icon name="close" size={22} color="#fff" />
            </Pressable>
          </View>
        </View>
        <View className="flex-1">
          {/* 押す場所（前・次）は中身の下に置く。中身は紹介のカード・ステッカーのほかは押されない（StoryBody） */}
          <View className="absolute inset-0 flex-row">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("前の Kemuri")}
              onPressIn={tapZoneIn}
              onPress={() => tapZone("prev")}
              onLongPress={hold}
              onPressOut={() => setHeld(false)}
              delayLongPress={220}
              className="flex-1"
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("次の Kemuri")}
              onPressIn={tapZoneIn}
              onPress={() => tapZone("next")}
              onLongPress={hold}
              onPressOut={() => setHeld(false)}
              delayLongPress={220}
              className="flex-[2]"
            />
          </View>
          <StoryBody
            key={story.id}
            story={story}
            onReady={() => setReady(story.id)}
            paused={paused}
            muted={soundOff}
            overlay={story.stickers?.length ? { renderSticker: (s, unit) => <InteractiveSticker sticker={s} unit={unit} h={handlers} /> } : undefined}
          />
          {(story.image || story.video) && !isReady ? (
            <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
              <ActivityIndicator color="#fff" accessibilityLabel={story.video ? t("動画を読み込んでいます") : t("写真を読み込んでいます")} />
            </View>
          ) : null}
          {/* ダブルタップ・♥ の大きなハート */}
          {hearts.map((id) => (
            <View key={id} pointerEvents="none" className="absolute inset-0 items-center justify-center">
              <FxOnce kind="heart" onDone={() => setHearts((h) => h.filter((x) => x !== id))}>
                <Txt maxFontSizeMultiplier={1} style={{ fontSize: 96, lineHeight: 112 }} testID="story-big-heart">
                  ❤️
                </Txt>
              </FxOnce>
            </View>
          ))}
          {publicComments && !typing ? <CommentStream key={story.id} comments={comments} hidden={held || !!panel} /> : null}
        </View>
        {story.note ? (
          <View className="flex-row items-center gap-[8px] px-[12px] py-[10px]" style={chrome}>
            <NoteActions noteId={story.note} mine={mine} />
          </View>
        ) : mine ? (
          <View className="flex-row items-center gap-[8px] px-[12px] py-[10px]" style={chrome}>
            <OwnBar story={story} viewers={viewers.length} reactions={reactions.total} comments={comments.length} onOpen={(tab) => setPanel({ kind: "insights", tab })} />
          </View>
        ) : (
          <View style={chrome}>
            {typing ? (
              <View className="flex-row justify-around px-[12px] pt-[6px]" accessibilityLabel={t("すぐ送れる絵文字")}>
                {QUICK_REACTIONS.map((emoji) => (
                  <Pressable
                    key={emoji}
                    accessibilityRole="button"
                    accessibilityLabel={t("{emoji} を送る", { emoji })}
                    disabled={sending}
                    onPress={() => sendEmoji(emoji)}
                    className="h-[46px] w-[46px] items-center justify-center rounded-full"
                    style={({ pressed }) => ({ transform: [{ scale: pressed ? 1.25 : 1 }] })}
                  >
                    <Txt maxFontSizeMultiplier={1} className="text-[28px] leading-[36px]">
                      {emoji}
                    </Txt>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <View className="flex-row items-center gap-[8px] px-[12px] py-[10px]">
              <TextInput
                ref={replyInput}
                underlineColorAndroid="transparent"
                value={reply}
                onChangeText={setReply}
                onFocus={() => setTyping(true)}
                // 絵文字を押すと先に入力欄から外れるので、少し待ってから閉じる（すぐ閉じると、押した絵文字が消えて届かない）
                onBlur={() => setTimeout(() => setTyping((t) => (t && !replyRef.current ? false : t)), 250)}
                placeholder={publicComments ? t("コメントする…") : t("メッセージを送る…")}
                placeholderTextColor="rgba(255,255,255,0.6)"
                accessibilityLabel={publicComments ? t("Kemuri にコメント") : t("Kemuri に返事")}
                maxFontSizeMultiplier={1.4}
                maxLength={1000}
                onSubmitEditing={() => reply.trim() && void send(reply.trim())}
                className="h-[42px] flex-1 rounded-full px-[16px] text-[14px]"
                style={{ color: "#fff", borderWidth: 1.5, borderColor: "rgba(255,255,255,0.45)", outlineStyle: "none" } as object}
              />
              {reply.trim() ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={publicComments ? t("コメントを送る") : t("返事を送る")}
                  disabled={sending}
                  onPress={() => void send(reply.trim())}
                  className="h-[42px] w-[42px] items-center justify-center rounded-full bg-accent"
                >
                  <Icon name="send" size={18} tone="panel" />
                </Pressable>
              ) : (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={liked ? t("♥ を送りました") : t("♥ を送る")}
                    disabled={sending}
                    onPress={() => likeRef.current(false)}
                    className="h-[42px] w-[40px] items-center justify-center"
                  >
                    <Kick fire={heartKick} kind="bump">
                      <Icon name={liked ? "heart-filled" : "heart"} size={24} color={liked ? ACTION_COLORS.react : "#fff"} />
                    </Kick>
                  </Pressable>
                  {publicComments ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("コメント {n} 件を見る", { n: comments.length })}
                      onPress={() => setPanel({ kind: "comments" })}
                      className="h-[42px] min-w-[38px] flex-row items-center justify-center gap-[3px]"
                    >
                      <Icon name="reply" size={22} color="#fff" />
                      {comments.length > 0 ? (
                        <Txt maxFontSizeMultiplier={1} className="text-[12px] font-bold" style={{ color: "#fff" }}>
                          {comments.length}
                        </Txt>
                      ) : null}
                    </Pressable>
                  ) : null}
                  {reshareable ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={t("自分の Kemuri に載せる")} onPress={reshare} className="h-[42px] w-[38px] items-center justify-center">
                      <Icon name="story" size={23} color="#fff" />
                    </Pressable>
                  ) : null}
                  {shareable ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={t("この Kemuri を DM で送る")} onPress={shareToDm} className="h-[42px] w-[38px] items-center justify-center">
                      <Icon name="send" size={22} color="#fff" />
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>
          </View>
        )}
        {asking ? <QuestionBox story={story} sticker={asking} bottom={insets.bottom + keyboard} onClose={() => setAsking(null)} /> : null}
        {panel?.kind === "comments" ? (
          <CommentsPanel story={story} comments={comments} reactions={reactions} canSign={canSign} bottom={panelBottom} onClose={() => setPanel(null)} />
        ) : panel?.kind === "insights" ? (
          <StoryInsights
            story={story}
            viewers={viewers.map((v) => ({ ...v, emoji: viewerEmoji(v.pubkey) }))}
            reactions={reactions}
            comments={comments}
            initial={panel.tab}
            bottom={panelBottom}
            onClose={() => setPanel(null)}
          />
        ) : null}
      </Animated.View>
    </View>
  );
}
