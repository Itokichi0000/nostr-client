// けむり（ストーリー）を見る画面。Instagram と同じ動き：
//   - 1 人のけむりを古い順に 6 秒ずつ送り、終わったら次の人のけむりへ。左を押すと戻る、右を押すと次へ
//   - 押しているあいだは止める（まわりの表示も隠す）。下へはらうと閉じる、横にはらうと次・前の人へ
//   - 返事は DM（NIP-17）で送る。返事の欄を押すと、すぐ送れる絵文字の並びも出る。
//     フォローの人のふつうの写真つき投稿から来たけむりは、元の投稿に ♥・返信・「投稿を開く」
//   - 自分のけむり：残りの時間・見た人・見せた人（封をして届けたもの）・消す・もう 1 つ上げる
//   - ほかの人のけむり：⋯ からミュート。見たことは、上げた人にだけ知らせる（sendStoryView。設定でオフにできる）
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Keyboard, PanResponder, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { openSheet, useSheetOpen } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { openPeopleSheet } from "@/components/story/PeopleSheet";
import { StoryBody } from "@/components/story/StoryBody";
import { Txt } from "@/components/Txt";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useScreenWebKeys } from "@/hooks/useWebKeys";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName, relativeTime, snippet } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { sendDm } from "@/nostr/dm/store";
import { usePreloadProfiles } from "@/nostr/directory";
import { useNote } from "@/nostr/eventCache";
import { useNoteStats, watchStats } from "@/nostr/stats";
import { explainReadonly, toggleQuickReaction } from "@/components/note/noteMenu";
import { deleteStory, markStorySeen, sendStoryView, setStoryMuted, useStories, useStoryRings, useStoryViewers, type Story } from "@/nostr/stories";

const STEP_MS = 6000;
/** 返事の欄を押したときに出す、すぐ送れる絵文字 */
const QUICK_REACTIONS = ["🔥", "😂", "😮", "😢", "👏", "😍"];

/** 消えるまでの残り（「あと 5 時間」） */
function timeLeft(expires: number): string {
  const left = expires - Math.floor(Date.now() / 1000);
  if (left <= 0) return "まもなく消える";
  return left >= 3600 ? `あと ${Math.floor(left / 3600)} 時間` : `あと ${Math.max(1, Math.ceil(left / 60))} 分`;
}

/** 自分のけむりの下の段：見た人・見せた人・もう 1 つ上げる */
function OwnBar({ story }: { story: Story }) {
  const viewers = useStoryViewers(story.id);
  // 一覧を開いたときに名前で出せるよう、先に読んでおく
  usePreloadProfiles(useMemo(() => [...viewers.map((v) => v.pubkey), ...(story.to ?? [])].slice(0, 100), [viewers, story.to]));
  const pill = "h-[42px] flex-row items-center gap-[6px] rounded-full px-[16px]";
  const pillStyle = { borderWidth: 1.5, borderColor: "rgba(255,255,255,0.45)" };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`見た人 ${viewers.length} 人`}
        onPress={() =>
          openPeopleSheet(
            `見た人（${viewers.length} 人）`,
            viewers,
            "まだだれも見ていません。見た人の Noroshi が知らせるので、ほかのアプリで見た人・知らせない設定の人は出ません",
          )
        }
        className={pill}
        style={pillStyle}
      >
        <Icon name="eye" size={19} color="#fff" />
        <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
          {viewers.length}
        </Txt>
      </Pressable>
      {story.to && story.to.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`見せた人 ${story.to.length} 人`}
          onPress={() => openPeopleSheet(`見せた人（${story.to?.length ?? 0} 人）`, (story.to ?? []).map((pubkey) => ({ pubkey })), "")}
          className={pill}
          style={pillStyle}
        >
          <Icon name={story.audience === "chosen" ? "user-plus" : "heart"} size={18} color="#fff" />
          <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
            {story.to.length} 人に
          </Txt>
        </Pressable>
      ) : null}
      <View className="flex-1" />
      <Pressable accessibilityRole="button" accessibilityLabel="もう 1 つけむりを上げる" onPress={() => router.push("/story-new")} className={pill} style={pillStyle}>
        <Icon name="plus" size={17} color="#fff" />
        <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
          けむりを足す
        </Txt>
      </Pressable>
    </>
  );
}

function Progress({ count, index, started, paused }: { count: number; index: number; started: number; paused: boolean }) {
  // 今のけむりの進み具合は、短い間隔で描き直す（この小さな部品だけ）
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [paused]);
  const frac = Math.max(0, Math.min(1, (now - started) / STEP_MS));
  return (
    <View className="flex-row gap-[4px] px-[10px]">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} className="h-[3px] flex-1 overflow-hidden rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.3)" }}>
          <View className="h-full rounded-full bg-white" style={{ width: `${i < index ? 100 : i === index ? frac * 100 : 0}%` }} />
        </View>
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
    watchStats([noteId], me);
  }, [noteId, me]);
  const pill = "h-[42px] flex-row items-center gap-[6px] rounded-full px-[16px]";
  const pillStyle = { borderWidth: 1.5, borderColor: "rgba(255,255,255,0.45)" };
  return (
    <>
      {mine ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={liked ? "いいね済み。押すと取り消し" : "この投稿にいいね"}
          onPress={() => {
            if (!canSign) return explainReadonly();
            if (event) toggleQuickReaction(event);
          }}
          className={pill}
          style={pillStyle}
        >
          <Icon name={liked ? "heart-filled" : "heart"} size={20} color="#fff" />
          <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
            {liked ? "いいね済み" : "いいね"}
          </Txt>
        </Pressable>
      )}
      {mine ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="この投稿に返信"
          onPress={() => (canSign ? router.push(`/compose?reply=${noteId}`) : explainReadonly())}
          className={pill}
          style={pillStyle}
        >
          <Icon name="reply" size={19} color="#fff" />
          <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
            返信
          </Txt>
        </Pressable>
      )}
      <View className="flex-1" />
      <Pressable accessibilityRole="link" accessibilityLabel="投稿を開く" onPress={() => router.push(`/thread/${noteId}`)} className={pill} style={pillStyle}>
        <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
          投稿を開く
        </Txt>
        <Icon name="chevron-right" size={16} color="#fff" />
      </Pressable>
    </>
  );
}

export default function StoryScreen() {
  const { pubkey = "" } = useLocalSearchParams<{ pubkey: string }>();
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const people = useMemo(() => new Set([...(me ? [me] : []), ...follows, pubkey]), [me, follows, pubkey]);
  const rings = useStoryRings(people);
  // 送る順番（ホームの列と同じ）。見ているうちに「見た」の人が後ろへ動いても順番が変わらないよう、最初に決めたものを使う
  const [order, setOrder] = useState<string[]>([]);
  if (order.length === 0 && rings.length > 0) setOrder(rings.map((r) => r.pubkey));
  const at = order.indexOf(pubkey);
  const go = (d: 1 | -1) => {
    const next = at >= 0 ? order[at + d] : undefined;
    if (!next || !rings.some((r) => r.pubkey === next)) {
      if (d === 1) goBack();
      return false;
    }
    router.setParams({ pubkey: next });
    return true;
  };
  return <StoryPerson key={pubkey} pubkey={pubkey} onNextPerson={() => go(1)} onPrevPerson={() => go(-1)} />;
}

function StoryPerson({ pubkey, onNextPerson, onPrevPerson }: { pubkey: string; onNextPerson: () => boolean; onPrevPerson: () => boolean }) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const insets = useSafeAreaInsets();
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
  const [started, setStarted] = useState(() => Date.now());
  const [typing, setTyping] = useState(false);
  const [held, setHeld] = useState(false);
  const [reply, setReply] = useState("");
  const replyRef = useRef(reply);
  useEffect(() => {
    replyRef.current = reply;
  });
  const [sending, setSending] = useState(false);
  // ほかの画面（プロフィール・返信・投稿）を上に開いているあいだも止める。止めないと、見ていないけむりを「見た」と送り、
  // 6 秒たつと上に開いた画面まで閉じていた
  const focused = useIsFocused();
  const paused = typing || sending || held || sheetOpen || !focused;
  // 返事を打つあいだ、欄と絵文字の並びがキーボードに隠れないよう下をあける
  const keyboard = useKeyboardInset();
  const mine = pubkey === me;

  const next = () => {
    if (i + 1 < stories.length) {
      setIndex(i + 1);
      setStarted(Date.now());
    } else onNextPerson();
  };
  const prev = () => {
    if (i === 0 && onPrevPerson()) return;
    setIndex(Math.max(0, i - 1));
    setStarted(Date.now());
  };

  useEffect(() => {
    if (!story) return;
    markStorySeen(story.id);
    if (!mine) sendStoryView(story);
  }, [story, mine]);

  // 止めていたあいだの時間は数えない（止めた位置から続ける）
  const pausedAt = useRef<number | null>(null);
  useEffect(() => {
    if (paused) {
      pausedAt.current ??= Date.now();
      return;
    }
    if (pausedAt.current !== null) {
      const d = Date.now() - pausedAt.current;
      pausedAt.current = null;
      setStarted((s) => s + d);
    }
  }, [paused]);

  // 6 秒で次へ（返事を打っている・押しているあいだは止める）
  const nextRef = useRef(next);
  const prevRef = useRef(prev);
  useEffect(() => {
    nextRef.current = next;
    prevRef.current = prev;
  });
  useEffect(() => {
    if (!story || paused) return;
    const left = Math.max(300, STEP_MS - (Date.now() - started));
    const t = setTimeout(() => nextRef.current(), left);
    return () => clearTimeout(t);
  }, [story, paused, started]);

  // 下へはらうと閉じる・横にはらうと次・前の人へ
  const [drag] = useState(() => new Animated.Value(0));
  const personRef = useRef({ onNextPerson, onPrevPerson });
  useEffect(() => {
    personRef.current = { onNextPerson, onPrevPerson };
  });
  const pan = useMemo(
    () =>
      // 手の動きのときだけ personRef を読む（描くときには読まない）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 16 || g.dy > 16,
        onPanResponderGrant: () => setHeld(true),
        onPanResponderMove: (_, g) => {
          if (g.dy > 0 && g.dy > Math.abs(g.dx)) drag.setValue(g.dy);
        },
        onPanResponderRelease: (_, g) => {
          setHeld(false);
          const vertical = g.dy > Math.abs(g.dx);
          if (vertical && g.dy > 110) return goBack();
          Animated.spring(drag, { toValue: 0, useNativeDriver: false }).start();
          if (vertical) return;
          if (g.dx < -60) personRef.current.onNextPerson();
          else if (g.dx > 60) personRef.current.onPrevPerson();
        },
        onPanResponderTerminate: () => {
          setHeld(false);
          Animated.spring(drag, { toValue: 0, useNativeDriver: false }).start();
        },
      }),
    [drag],
  );

  // パソコンでは ← → で前・次、スペースで止める
  useScreenWebKeys((e) => {
    if (e.key === "ArrowRight") return nextRef.current(), true;
    if (e.key === "ArrowLeft") return prevRef.current(), true;
    if (e.key === " ") return setHeld((h) => !h), true;
  });

  if (!story)
    return (
      <View className="flex-1 items-center justify-center gap-[12px] bg-black">
        {focused ? <StatusBar style="light" /> : null}
        <Txt style={{ color: "#fff" }}>けむりは消えました</Txt>
        <Pressable accessibilityRole="button" accessibilityLabel="閉じる" onPress={goBack} className="rounded-full bg-accent px-[16px] py-[8px]">
          <Txt tone="panel" className="font-bold">
            閉じる
          </Txt>
        </Pressable>
      </View>
    );

  const send = async (text: string) => {
    if (!canSign) {
      toast("返事は署名方式でログインすると送れます", "error");
      return;
    }
    setSending(true);
    try {
      const quote = story.text ? `「${snippet(story.text, 24)}」` : "写真";
      await sendDm(pubkey, `けむり${quote}へ：${text}`);
      feedback.sent();
      toast([...text].length <= 2 && !/\w/.test(text) ? `${text} を DM で送りました` : "DM で返事を送りました");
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

  const remove = () =>
    Alert.alert("このけむりを消しますか？", story.close ? undefined : "対応しているリレーとクライアントから消えます", [
      { text: "やめる", style: "cancel" },
      {
        text: "消す",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteStory(story);
            toast("けむりを消しました");
            if (stories.length <= 1) goBack();
          } catch (e) {
            toast(e instanceof Error ? e.message : String(e), "error");
          }
        },
      },
    ]);

  const more = () => {
    const name = displayName(profile, pubkey);
    openSheet({
      title: name,
      items: [
        { label: `${name} のプロフィール`, icon: "user", onPress: () => router.push(`/user/${pubkey}`) },
        {
          label: storyMuted ? `${name} のけむりのミュートを解除` : `${name} のけむりをミュート`,
          icon: storyMuted ? "eye" : "eye-off",
          hint: storyMuted ? undefined : "ホームのけむりの列に出なくなります（フォローはそのまま）",
          onPress: () => {
            setStoryMuted(pubkey, !storyMuted);
            toast(storyMuted ? "けむりのミュートを解除しました" : "けむりをミュートしました");
          },
        },
      ],
    });
  };

  // 押しているあいだは、まわりの表示を隠して写真だけを見せる
  const chrome = { opacity: held ? 0 : 1 };
  const opacity = drag.interpolate({ inputRange: [0, 300], outputRange: [1, 0.4], extrapolate: "clamp" });

  return (
    // Animated.View には className（NativeWind）が効かないので、広がり・地の色も style で付ける（効かないと画面が 125px に縮んでいた）
    <Animated.View
      style={{ flex: 1, backgroundColor: "#000", paddingTop: insets.top + 6, paddingBottom: insets.bottom + keyboard, transform: [{ translateY: drag }], opacity }}
      accessibilityLabel="けむり"
      {...pan.panHandlers}
    >
      {/* 黒い地の上なので、明るいテーマでもステータスバー（時刻・電池）は白で描く（上に開いた画面では元に戻す） */}
      {focused ? <StatusBar style="light" /> : null}
      <View style={chrome}>
        <Progress count={stories.length} index={i} started={started} paused={paused} />
        <View className="flex-row items-center gap-[10px] px-[12px] py-[10px]">
          <Pressable accessibilityRole="link" accessibilityLabel={`${displayName(profile, pubkey)} のプロフィール`} onPress={() => router.push(`/user/${pubkey}`)}>
            <Avatar pubkey={pubkey} size={34} />
          </Pressable>
          <View className="flex-1">
            <Txt className="text-[14px] font-bold" style={{ color: "#fff" }} numberOfLines={1}>
              {mine ? "あなた" : displayName(profile, pubkey)}
            </Txt>
            <Txt className="text-[11.5px]" style={{ color: "rgba(255,255,255,0.75)" }} numberOfLines={1}>
              {relativeTime(story.createdAt)}
              {mine ? ` · ${timeLeft(story.expires)}` : ""}
              {story.audience === "chosen" ? " · 選んだ人だけ" : story.close ? " · 親しい友達だけ" : story.note ? " · 写真の投稿" : ""}
            </Txt>
          </View>
          {mine && !story.note ? (
            <Pressable accessibilityRole="button" accessibilityLabel="このけむりを消す" hitSlop={8} onPress={remove} className="p-[6px]">
              <Icon name="trash" size={20} color="#fff" />
            </Pressable>
          ) : null}
          {!mine ? (
            <Pressable accessibilityRole="button" accessibilityLabel="そのほかの操作" hitSlop={8} onPress={more} className="p-[6px]">
              <Icon name="more" size={20} color="#fff" />
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel="閉じる" hitSlop={8} onPress={goBack} className="p-[6px]">
            <Icon name="close" size={22} color="#fff" />
          </Pressable>
        </View>
      </View>
      <View className="flex-1">
        {/* 押す場所（前・次）は中身の下に置く。中身は紹介のカードのほかは押されない（StoryBody） */}
        <View className="absolute inset-0 flex-row">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="前のけむり"
            onPress={prev}
            onLongPress={() => setHeld(true)}
            onPressOut={() => setHeld(false)}
            delayLongPress={220}
            className="flex-1"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="次のけむり"
            onPress={next}
            onLongPress={() => setHeld(true)}
            onPressOut={() => setHeld(false)}
            delayLongPress={220}
            className="flex-[2]"
          />
        </View>
        <StoryBody story={story} />
      </View>
      {story.note ? (
        <View className="flex-row items-center gap-[8px] px-[12px] py-[10px]" style={chrome}>
          <NoteActions noteId={story.note} mine={mine} />
        </View>
      ) : mine ? (
        <View className="flex-row items-center gap-[8px] px-[12px] py-[10px]" style={chrome}>
          <OwnBar story={story} />
        </View>
      ) : (
        <View style={chrome}>
          {typing ? (
            <View className="flex-row justify-around px-[12px] pt-[6px]" accessibilityLabel="すぐ送れる絵文字">
              {QUICK_REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  accessibilityRole="button"
                  accessibilityLabel={`${emoji} を送る`}
                  disabled={sending}
                  onPress={() => void send(emoji)}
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
              underlineColorAndroid="transparent"
              value={reply}
              onChangeText={setReply}
              onFocus={() => setTyping(true)}
              // 絵文字を押すと先に入力欄から外れるので、少し待ってから閉じる（すぐ閉じると、押した絵文字が消えて届かない）
              onBlur={() => setTimeout(() => setTyping((t) => (t && !replyRef.current ? false : t)), 250)}
              placeholder="けむりに返事（DM で届きます）"
              placeholderTextColor="rgba(255,255,255,0.6)"
              accessibilityLabel="けむりに返事"
              maxFontSizeMultiplier={1.4}
              onSubmitEditing={() => reply.trim() && void send(reply.trim())}
              className="h-[42px] flex-1 rounded-full px-[16px] text-[14px]"
              style={{ color: "#fff", borderWidth: 1.5, borderColor: "rgba(255,255,255,0.45)", outlineStyle: "none" } as object}
            />
            {reply.trim() ? (
              <Pressable accessibilityRole="button" accessibilityLabel="返事を送る" disabled={sending} onPress={() => void send(reply.trim())} className="h-[42px] w-[42px] items-center justify-center rounded-full bg-accent">
                <Icon name="send" size={18} tone="panel" />
              </Pressable>
            ) : (
              <Pressable accessibilityRole="button" accessibilityLabel="♥ を送る" disabled={sending} onPress={() => void send("❤️")} className="h-[42px] w-[42px] items-center justify-center">
                <Icon name="heart" size={24} color="#fff" />
              </Pressable>
            )}
          </View>
        </View>
      )}
    </Animated.View>
  );
}
