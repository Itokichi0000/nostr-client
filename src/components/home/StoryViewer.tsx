// のろしの全画面表示。写真を 1 枚ずつ、5 秒でめくる。右を押すと次・左を押すと前・長押しで止める。
// その人の写真が終わったら次の人へ。下へスワイプ（パソコンは Esc）で閉じる
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, PanResponder, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWebKeys } from "@/hooks/useWebKeys";
import { useNow } from "@/lib/clock";
import { displayName, readable, relativeTime } from "@/lib/format";
import { useOverlayOpen } from "@/lib/overlay";
import { useAccount, useCanSign } from "@/nostr/account";
import { useNoteStats, watchStats } from "@/nostr/stats";
import { markStorySeen } from "@/nostr/storySeen";
import type { StoryPost } from "@/nostr/stories";
import { ThemeScope, useTheme } from "@/theme/ThemeProvider";
import { Avatar } from "../Avatar";
import { Icon, type IconName } from "../icons/Icon";
import { explainReadonly, toggleQuickReaction } from "../note/noteMenu";
import { Txt } from "../Txt";
import type { StoryGroup } from "./Stories";

/** 1 枚を見せる時間 */
const SHOW_MS = 5000;
const TICK_MS = 50;
/** 読み込めない写真で止まり続けないよう、これだけ待ったら進め始める */
const LOAD_WAIT_MS = 6000;
/** パソコンの広い画面でも、写真の列はこの幅まで（真ん中に置く） */
const MAX_WIDTH = 560;
const WHITE = "#ffffff";
const DIM = "rgba(255,255,255,0.72)";

type Slide = { post: StoryPost; image: number };

const slidesOf = (g: StoryGroup): Slide[] => g.posts.flatMap((post) => post.images.map((_, image) => ({ post, image })));

/** まだ見ていないいちばん古い写真（全部見ていたら最初から） */
function firstUnseen(slides: Slide[], seenAt: number): number {
  const i = slides.findIndex((s) => s.post.at > seenAt);
  return i < 0 ? 0 : i;
}

/** 上の進み具合のバー。止めているあいだは進まない。最後まで進んだら onDone */
function Progress({ count, index, paused, onDone }: { count: number; index: number; paused: boolean; onDone: () => void }) {
  const [elapsed, setElapsed] = useState(0);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    if (paused) return;
    const id = setInterval(() => setElapsed((e) => Math.min(SHOW_MS, e + TICK_MS)), TICK_MS);
    return () => clearInterval(id);
  }, [paused]);
  useEffect(() => {
    if (elapsed >= SHOW_MS) done.current();
  }, [elapsed]);
  return (
    <View className="flex-row gap-[3px] px-[10px]">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} className="h-[3px] flex-1 overflow-hidden rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.3)" }}>
          <View
            className="h-full rounded-full"
            style={{ backgroundColor: WHITE, width: i < index ? "100%" : i > index ? "0%" : `${(elapsed / SHOW_MS) * 100}%` }}
          />
        </View>
      ))}
    </View>
  );
}

function ActionButton({ icon, label, a11y, onPress, color = WHITE }: { icon: IconName; label: string; a11y: string; onPress: () => void; color?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      hitSlop={6}
      onPress={onPress}
      className="h-[40px] flex-row items-center gap-[6px] rounded-full px-[14px]"
      style={({ pressed }) => ({ backgroundColor: pressed ? "rgba(255,255,255,0.24)" : "rgba(255,255,255,0.14)" })}
    >
      <Icon name={icon} size={19} color={color} weight={2.1} />
      <Txt className="text-[13px] font-bold" style={{ color: WHITE }}>
        {label}
      </Txt>
    </Pressable>
  );
}

/**
 * groups・seenAt は開いたときのもの（めくっているあいだに「見た」印が変わっても、並びとめくる順を動かさない）
 */
export function StoryViewer({
  groups,
  seenAt,
  start,
  onClose,
}: {
  groups: StoryGroup[];
  seenAt: Record<string, number>;
  start: number;
  onClose: () => void;
}) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const now = useNow();
  useOverlayOpen(true);

  /** その人のどこから見せるか：開いたときに見ていなかった人は、まだ見ていない写真から（自分・見終わった人は最初から） */
  const startOf = (gi: number) => {
    const g = groups[gi];
    return g.unseen ? firstUnseen(slidesOf(g), seenAt[g.pubkey] ?? 0) : 0;
  };
  const [pos, setPos] = useState(() => ({ group: start, slide: startOf(start) }));
  const group = groups[pos.group];
  const slides = useMemo(() => slidesOf(group), [group]);
  const slide = slides[Math.min(pos.slide, slides.length - 1)];
  const post = slide.post;
  const image = post.images[slide.image];
  const profile = useProfileValue(post.pubkey);
  const name = displayName(profile, post.pubkey);
  const stats = useNoteStats(post.id);

  const [held, setHeld] = useState(false);
  const slideKey = `${post.id}:${slide.image}`;
  // 読み込めた（または読み込めなかった）写真。読み込めるまではバーを進めない
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const loaded = loadedKey === slideKey;
  const failed = failedKey === slideKey;
  useEffect(() => {
    const id = setTimeout(() => setLoadedKey(slideKey), LOAD_WAIT_MS);
    return () => clearTimeout(id);
  }, [slideKey]);

  // 見た印を付け、いいねの状態を聞き、次の写真を先に読んでおく
  useEffect(() => {
    if (me) markStorySeen(me, post.pubkey, post.at);
    watchStats([post.id], me);
    const next = slides[pos.slide + 1] ?? (groups[pos.group + 1] ? slidesOf(groups[pos.group + 1])[0] : undefined);
    if (next) void Image.prefetch(next.post.images[next.image].url).catch(() => {});
  }, [me, post, slides, pos, groups]);

  const next = () => {
    if (pos.slide < slides.length - 1) setPos({ group: pos.group, slide: pos.slide + 1 });
    else if (pos.group < groups.length - 1) setPos({ group: pos.group + 1, slide: startOf(pos.group + 1) });
    else onClose();
  };
  const prev = () => {
    if (pos.slide > 0) setPos({ group: pos.group, slide: pos.slide - 1 });
    else if (pos.group > 0) setPos({ group: pos.group - 1, slide: 0 });
  };
  /** 閉じてからほかの画面へ（重ねた画面の下に開かないように） */
  const goTo = (path: string) => {
    onClose();
    setTimeout(() => router.push(path as never), 60);
  };

  useWebKeys((e) => {
    if (e.key === "Escape") return onClose(), true;
    if (e.key === "ArrowRight") return next(), true;
    if (e.key === "ArrowLeft") return prev(), true;
    if (e.key === " ") return setHeld((h) => !h), true;
  });

  // 下へスワイプで閉じる（onClose は呼ぶ側で変わらないようにしてある）
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) => g.dy > 12 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
        onPanResponderRelease: (_e, g) => {
          if (g.dy > 80) onClose();
        },
      }),
    [onClose],
  );

  const liked = stats.likedByMe;

  return (
    <Modal visible transparent={false} animationType="fade" onRequestClose={onClose} supportedOrientations={["portrait"]}>
      <ThemeScope style={{ flex: 1, backgroundColor: "#000000", paddingTop: insets.top + 6, paddingBottom: insets.bottom + 8 }}>
        <View className="w-full flex-1 self-center" style={{ maxWidth: MAX_WIDTH }} {...pan.panHandlers}>
          <Progress key={slideKey} count={slides.length} index={pos.slide} paused={held || !loaded} onDone={next} />
          <View className="h-[52px] flex-row items-center gap-[10px] px-[12px]">
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`${name}のプロフィール`}
              onPress={() => goTo(`/user/${post.pubkey}`)}
              className="flex-1 flex-row items-center gap-[9px]"
            >
              <Avatar pubkey={post.pubkey} size={34} />
              <Txt round className="shrink text-[14px]" style={{ color: WHITE }} numberOfLines={1}>
                {post.pubkey === me ? "自分" : name}
              </Txt>
              <Txt className="text-[12px]" style={{ color: DIM }}>
                {relativeTime(post.at, now)}
              </Txt>
              {held ? <Icon name="play" size={14} color={DIM} /> : null}
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="閉じる" hitSlop={12} onPress={onClose}>
              <View className="h-[34px] w-[34px] items-center justify-center rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.16)" }}>
                <Icon name="close" size={18} color={WHITE} />
              </View>
            </Pressable>
          </View>

          <View
            accessible
            accessibilityRole="adjustable"
            accessibilityHint="上下にスワイプでめくる"
            accessibilityLabel={`写真 ${pos.slide + 1}/${slides.length}${image.meta?.alt ? `、${image.meta.alt}` : ""}`}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={(e) => (e.nativeEvent.actionName === "increment" ? next() : prev())}
            className="flex-1 items-center justify-center"
          >
            {failed ? (
              <View className="items-center gap-[8px]">
                <Icon name="image" size={34} color={DIM} />
                <Txt className="text-[13px]" style={{ color: DIM }}>
                  写真を読み込めませんでした
                </Txt>
              </View>
            ) : (
              <Image
                key={slideKey}
                source={image.url}
                placeholder={image.meta?.blurhash ? { blurhash: image.meta.blurhash } : undefined}
                style={{ width: "100%", height: "100%" }}
                contentFit="contain"
                transition={120}
                accessible={false}
                onLoad={() => setLoadedKey(slideKey)}
                onError={() => {
                  setFailedKey(slideKey);
                  setLoadedKey(slideKey);
                }}
              />
            )}
            {/* 左の 3 割を押すと前、残りを押すと次。長押しのあいだは止める */}
            <View className="absolute inset-0 flex-row">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="前の写真"
                className="h-full"
                style={{ width: "30%" }}
                delayLongPress={250}
                onLongPress={() => setHeld(true)}
                onPressOut={() => setHeld(false)}
                onPress={prev}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="次の写真"
                className="h-full flex-1"
                delayLongPress={250}
                onLongPress={() => setHeld(true)}
                onPressOut={() => setHeld(false)}
                onPress={next}
              />
            </View>
          </View>

          {post.text ? (
            <Txt className="px-[16px] pb-[10px] pt-[8px] text-[14px] leading-[21px]" style={{ color: WHITE }} numberOfLines={3}>
              {readable(post.text)}
            </Txt>
          ) : null}
          <View className="flex-row items-center gap-[8px] px-[12px]">
            <ActionButton
              icon={liked ? "heart-filled" : "heart"}
              color={liked ? colors.accent : WHITE}
              label={liked ? "いいね済み" : "いいね"}
              a11y={liked ? "いいね済み。押すと取り消し" : "いいね"}
              onPress={() => (canSign ? toggleQuickReaction(post.event) : explainReadonly())}
            />
            <ActionButton
              icon="reply"
              label="返信"
              a11y="返信する"
              onPress={() => (canSign ? goTo(`/compose?reply=${post.id}`) : explainReadonly())}
            />
            <View className="flex-1" />
            <ActionButton icon="chevron-right" label="投稿を開く" a11y="投稿を開く" onPress={() => goTo(`/thread/${post.id}`)} />
          </View>
        </View>
      </ThemeScope>
    </Modal>
  );
}
