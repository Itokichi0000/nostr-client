// ハイライトを見る画面：まとまりの中の Kemuri を、Kemuri を見る画面と同じ見た目で古いものから順に見る。
// 上の棒は UI のスレッドで伸ばす（10-56 章。setInterval で描き直さない）。押しているあいだ止める、左を押すと前・右を押すと次、最後まで見たら閉じる。
// 中身は上げ直した投稿（kind 20・22 ＋ noroshi-highlight）を useNote で読み（署名を確かめたものだけ）、highlightStory で Kemuri として描く（StoryBody）。
// 読めないもの・書いた人が違うものは飛ばす。上にはまとまりの小さな表紙・名前・いま何番目か（3/8）。
// 「⋯」はだれでも「リンクをコピー」（njump.me の naddr）、自分のまとまりは「編集」「この Kemuri を外す」も。開いたら「NEW」の印を消す（この端末で、この版まで見た）
import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { nip19 } from "nostr-tools";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";

import { Icon } from "@/components/icons/Icon";
import { runAction } from "@/components/note/noteMenu";
import { openSheet, useSheetOpen } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { highlightColorOf, highlightTitle } from "@/components/profile/ProfileHighlights";
import { HighlightCover } from "@/components/story/HighlightCover";
import { StoryBody } from "@/components/story/StoryBody";
import { prefetchStories, storyDuration } from "@/components/story/storyTiming";
import { Txt } from "@/components/Txt";
import { useWindowInsets } from "@/hooks/useWindowInsets";
import { useScreenWebKeys } from "@/hooks/useWebKeys";
import { Alert } from "@/lib/alert";
import { displayName, relativeTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { safeNaddr } from "@/lib/nip19Safe";
import { quietLongPress } from "@/lib/pressableStyleFix";
import { useAccount } from "@/nostr/account";
import { useNote } from "@/nostr/eventCache";
import type { Story } from "@/nostr/stories";
import { highlightStory, markHighlightSeen, removeFromHighlight, useHighlightSet, type LoadedSet } from "@/nostr/storyHighlights";
import { HIGHLIGHT_SET_KIND, isHighlightD } from "@/nostr/storyHighlightTags";
import { t } from "@/i18n";

const HEX = /^[0-9a-f]{64}$/;
/** 読み込めないものを飛ばすまで */
const SKIP_MS = 10_000;

function decode(naddr: unknown): { pubkey: string; d: string } | null {
  if (typeof naddr !== "string") return null;
  try {
    const r = nip19.decode(naddr);
    if (r.type !== "naddr" || r.data.kind !== HIGHLIGHT_SET_KIND || !HEX.test(r.data.pubkey) || !isHighlightD(r.data.identifier)) return null;
    return { pubkey: r.data.pubkey, d: r.data.identifier };
  } catch {
    return null;
  }
}

/** 見せる長さ：動画は動画の長さ（書いていなければ 15 秒、60 秒まで）、ほかは Kemuri と同じ */
function durationOf(s: Story): number {
  if (s.video) return Math.min(60, s.video.duration ?? 15) * 1000 + 300;
  return storyDuration(s);
}

/** 上の棒の 1 本（いま見ているものは progress で伸ばす） */
function Segment({ state, progress }: { state: "done" | "current" | "todo"; progress: SharedValue<number> }) {
  const fill = useAnimatedStyle(() => ({ transform: [{ scaleX: state === "done" ? 1 : state === "todo" ? 0 : progress.value }] }));
  return (
    <View style={{ height: 3, flex: 1, overflow: "hidden", borderRadius: 2, backgroundColor: "rgba(255,255,255,0.3)" }}>
      <Animated.View style={[{ height: "100%", width: "100%", borderRadius: 2, backgroundColor: "#fff", transformOrigin: "left" }, fill]} />
    </View>
  );
}

function Closed({ text }: { text: string }) {
  const focused = useIsFocused();
  return (
    <View className="flex-1 items-center justify-center gap-[12px] bg-black">
      {focused ? <StatusBar style="light" /> : null}
      <Txt style={{ color: "#fff" }}>{text}</Txt>
      <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} onPress={goBack} className="rounded-full bg-accent px-[16px] py-[8px]">
        <Txt tone="panel" className="font-bold">
          {t("閉じる")}
        </Txt>
      </Pressable>
    </View>
  );
}

export default function HighlightScreen() {
  const params = useLocalSearchParams<{ naddr?: string; start?: string }>();
  const target = useMemo(() => decode(params.naddr), [params.naddr]);
  const set = useHighlightSet(target?.pubkey, target?.d);
  if (!target) return <Closed text={t("このハイライトは開けません")} />;
  if (set === undefined)
    return (
      <View className="flex-1 items-center justify-center bg-black">
        <ActivityIndicator color="#fff" accessibilityLabel={t("読み込んでいます")} />
      </View>
    );
  if (!set) return <Closed text={t("このハイライトは見つかりませんでした")} />;
  const start = typeof params.start === "string" && HEX.test(params.start) ? params.start : undefined;
  return <Player set={set} owner={target.pubkey} start={start} />;
}

function Player({ set, owner, start }: { set: LoadedSet; owner: string; start?: string }) {
  const insets = useWindowInsets();
  const focused = useIsFocused();
  const sheetOpen = useSheetOpen();
  const me = useAccount((s) => s.pubkey);
  const mine = me === owner;
  const profile = useProfileValue(owner);
  // 開いたら、この版まで見たことにする（人のプロフィールの「NEW」の印を消す）
  useEffect(() => {
    if (me && !mine) markHighlightSeen(me, owner, set.d, set.createdAt);
  }, [me, mine, owner, set.d, set.createdAt]);
  // 古いものから順に（まとまりは新しいものが先に並んでいる）
  const order = useMemo(() => [...set.ids].reverse(), [set.ids]);
  const [i, setI] = useState(() => Math.max(0, start ? order.indexOf(start) : 0));
  const index = Math.min(i, Math.max(0, order.length - 1));
  const id = order[index];
  const event = useNote(id);
  const story = highlightStory(event, owner);
  // 次のものも先に読んでおく
  const nextEvent = useNote(order[index + 1]);
  const nextStory = highlightStory(nextEvent, owner);
  useEffect(() => prefetchStories([nextStory ?? undefined]), [nextStory]);

  const [held, setHeld] = useState(false);
  const hold = quietLongPress(() => setHeld(true));
  const [readyId, setReadyId] = useState<string | null>(null);
  // 先頭で「前」を押したら、はじめから見せ直す
  const [round, setRound] = useState(0);
  const isReady = !!story && readyId === story.id;
  const paused = held || !focused || sheetOpen;

  const next = () => {
    if (index >= order.length - 1) goBack();
    else setI(index + 1);
  };
  const prev = () => {
    if (index > 0) setI(index - 1);
    else setRound((r) => r + 1);
  };
  const nextRef = useRef(next);
  const prevRef = useRef(prev);
  useEffect(() => {
    nextRef.current = next;
    prevRef.current = prev;
  });

  // 読めないもの（ない・書いた人が違う・ハイライトでない）は飛ばす。読み込みが遅いものも 10 秒で
  const broken = event === null || (!!event && !story);
  useEffect(() => {
    if (story) return;
    const timer = setTimeout(() => nextRef.current(), broken ? 0 : SKIP_MS);
    return () => clearTimeout(timer);
  }, [id, story, broken]);
  // 写真が読めないままのときも 10 秒で見せはじめる
  useEffect(() => {
    if (!story || isReady) return;
    const timer = setTimeout(() => setReadyId(story.id), SKIP_MS);
    return () => clearTimeout(timer);
  }, [story, isReady]);

  const progress = useSharedValue(0);
  const storyId = story?.id;
  const onFinished = (sid: string) => {
    if (sid === storyId) nextRef.current();
  };
  const finishRef = useRef(onFinished);
  useEffect(() => {
    finishRef.current = onFinished;
  });
  const finished = (sid: string) => finishRef.current(sid);
  useEffect(() => {
    cancelAnimation(progress);
    progress.set(0);
  }, [storyId, round, progress]);
  const duration = story ? durationOf(story) : 6000;
  useEffect(() => {
    if (!storyId || paused || !isReady) {
      cancelAnimation(progress);
      return;
    }
    const left = Math.max(60, duration * (1 - progress.get()));
    progress.set(
      withTiming(1, { duration: left, easing: Easing.linear }, (done) => {
        if (done) runOnJS(finished)(storyId);
      }),
    );
    return () => cancelAnimation(progress);
  }, [storyId, round, paused, isReady, duration, progress]);

  // パソコンでは ← → で前・次、スペースで止める
  useScreenWebKeys((e) => {
    if (e.key === "ArrowRight") return nextRef.current(), true;
    if (e.key === "ArrowLeft") return prevRef.current(), true;
    if (e.key === " ") return setHeld((h) => !h), true;
  });

  const title = highlightTitle(set);
  const naddr = safeNaddr(HIGHLIGHT_SET_KIND, owner, set.d);
  const more = () =>
    openSheet({
      title,
      items: [
        ...(naddr
          ? [
              {
                label: t("リンクをコピー"),
                icon: "link" as const,
                onPress: () => void Clipboard.setStringAsync(`https://njump.me/${naddr}`).then(() => toast(t("リンクをコピーしました"))),
              },
            ]
          : []),
        ...(mine ? [{ label: t("ハイライトを編集"), icon: "edit" as const, onPress: () => router.push({ pathname: "/highlight-edit", params: { d: set.d } }) }] : []),
        ...(mine && id
          ? [
              {
                label: t("この Kemuri をハイライトから外す"),
                icon: "close" as const,
                tone: "hot" as const,
                onPress: () =>
                  Alert.alert(t("ハイライトから外しますか？"), t("このハイライトから外します（上げ直した投稿は残ります）"), [
                    { text: t("やめる"), style: "cancel" },
                    { text: t("外す"), style: "destructive", onPress: () => runAction(() => removeFromHighlight(set.d, id), t("ハイライトから外しました"), () => goBack()) },
                  ]),
              },
            ]
          : []),
      ],
    });

  return (
    <View style={{ flex: 1, backgroundColor: "#000", paddingTop: insets.top + 6, paddingBottom: insets.bottom + 8 }} accessibilityLabel={t("ハイライト：{title}", { title })}>
      {focused ? <StatusBar style="light" /> : null}
      <View className="flex-row gap-[4px] px-[10px]" accessibilityLabel={t("ハイライトの進み {i}/{n}", { i: index + 1, n: order.length })}>
        {order.map((x, k) => (
          <Segment key={x} state={k < index ? "done" : k === index ? "current" : "todo"} progress={progress} />
        ))}
      </View>
      <View className="flex-row items-center gap-[10px] px-[12px] py-[10px]">
        <HighlightCover owner={owner} image={set.image} firstId={set.ids[0]} title={title} size={36} color={highlightColorOf(set)} emoji={set.emoji} />
        <View className="flex-1">
          <View className="flex-row items-center gap-[6px]">
            <Txt className="shrink text-[14px] font-bold" style={{ color: "#fff" }} numberOfLines={1}>
              {title}
            </Txt>
            <Txt testID="highlight-position" maxFontSizeMultiplier={1.2} className="text-[11.5px] font-bold" style={{ color: "rgba(255,255,255,0.75)" }}>
              {`${index + 1}/${order.length}`}
            </Txt>
          </View>
          <Txt className="text-[11.5px]" style={{ color: "rgba(255,255,255,0.75)" }} numberOfLines={1}>
            {mine ? t("あなた") : displayName(profile, owner)}
            {story ? ` · ${relativeTime(story.createdAt)}` : ""}
          </Txt>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("そのほかの操作")} hitSlop={8} onPress={more} className="p-[6px]">
          <Icon name="more" size={20} color="#fff" />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} hitSlop={8} onPress={goBack} className="p-[6px]">
          <Icon name="close" size={22} color="#fff" />
        </Pressable>
      </View>
      <View className="flex-1 overflow-hidden rounded-[14px]">
        {/* 押す場所（前・次）は中身の下に置く。中身は紹介のカードのほかは押されない（StoryBody） */}
        <View className="absolute inset-0 flex-row">
          <Pressable accessibilityRole="button" accessibilityLabel={t("前の Kemuri")} onPress={() => prev()} onLongPress={hold} onPressOut={() => setHeld(false)} delayLongPress={220} className="flex-1" />
          <Pressable accessibilityRole="button" accessibilityLabel={t("次の Kemuri")} onPress={() => next()} onLongPress={hold} onPressOut={() => setHeld(false)} delayLongPress={220} className="flex-[2]" />
        </View>
        {story ? <StoryBody key={story.id} story={story} paused={paused} onReady={() => setReadyId(story.id)} /> : null}
        {!story || ((story.image || story.video) && !isReady) ? (
          <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
            <ActivityIndicator color="#fff" accessibilityLabel={t("読み込んでいます")} />
          </View>
        ) : null}
      </View>
    </View>
  );
}
