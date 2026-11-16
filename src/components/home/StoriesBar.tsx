// ホームのいちばん上のけむり（ストーリー）の列。Instagram と同じ形：
//   - 先頭は自分（＋ で新しいけむり）。まだ見ていないけむりのある人は、アイコンのまわりがグラデーションの輪で灯る。
//     親しい友達だけのけむりは緑の輪、見たけむりは細い灰色の輪
//   - 空の合図（NIP-38）は、アイコンの上の小さな吹き出し（Instagram のメモと同じ置き方）。自分の吹き出しを押すと合図を変える
//   - 長押し：ほかの人は「プロフィール・けむりをミュート」、自分は「新しいけむり・記録・親しい友達」
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";

import { Avatar } from "@/components/Avatar";
import { Enter } from "@/components/Enter";
import { MOTION, SquishView, useSquish } from "@/components/motion";
import { Icon } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { openStatusSheet } from "@/components/statusSheet";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { useSvgId } from "@/lib/svgId";
import { useAccount, useCanSign } from "@/nostr/account";
import { countRender } from "@/nostr/diagnostics";
import { useLiveStatuses, useStatus, type Status } from "@/nostr/status";
import { setStoryMuted, useStories, useStoryRings, watchPublicStories, type StoryRing } from "@/nostr/stories";
import { prefetchStories } from "@/components/story/storyTiming";
import { usePrefs } from "@/lib/prefs";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { pick } from "@/theme/skins";
import { withAlpha } from "@/theme/themes";
import { personColor, STORY_RING_COLORS, STORY_RING_WIDTHS, type StoryRingLook } from "@/theme/postLook";
import { t } from "@/i18n";

/** アイコンの大きさ・輪の外の大きさ・1 人ぶんの幅 */
const AVATAR = 60;
const RING = 70;
/** Ringed の既定の大きさ（Ringed の中では SIZE と呼ぶ。中で RING を作り直すと、既定の値が壊れる） */
const RING_SIZE = RING;
const ITEM_W = 78;
/** 列の高さ（吹き出しのぶんの上の余白・輪・名前・下の余白）。縮めるときに使う */
export const STORIES_ROW_HEIGHT = 16 + RING + 6 + 16 + 10;

/** 親しい友達だけのけむりの輪 */
const CLOSE_GREEN = "#1fbf5f";

export type RingKind = "unseen" | "close" | "seen" | "none";

export const ringKind = (r: StoryRing | undefined): RingKind => (!r ? "none" : !r.unseen ? "seen" : r.close ? "close" : "unseen");

/**
 * アイコンと、そのまわりの輪（プロフィールでは大きくして使う）。輪の色・太さ・見た人の輪は設定 → 見た目（prefs.storyRing）。
 * look を渡すと設定の代わりにそれで描く（設定画面の見本）
 */
export function Ringed({
  pubkey,
  kind,
  avatar = AVATAR,
  ring = RING_SIZE,
  border,
  look: forced,
}: {
  pubkey: string;
  kind: RingKind;
  avatar?: number;
  ring?: number;
  border?: "panel";
  look?: StoryRingLook;
}) {
  const SIZE = ring;
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  const saved = usePrefs((p) => p.storyRing);
  const look = forced ?? saved;
  const gid = useSvgId("story");
  // まだ見ていない輪の色（グラデーションか 1 色）
  const preset = STORY_RING_COLORS.find((c) => c.id === look.color);
  // ポップ：まだ見ていない輪は、着せ替えの色を人ごとに 1 色（太い線のふちつき）
  const popRing = pop && !forced;
  const unseen: string[] = popRing ? [skin.hi.story[pick(pubkey, skin.hi.story.length)]] : (preset?.colors ?? [look.color === "person" ? personColor(pubkey) : colors.accent]);
  const paint: string[] =
    kind === "close"
      ? look.close === "green"
        ? [CLOSE_GREEN]
        : unseen
      : kind === "seen"
        ? look.seen === "faded"
          ? unseen.map((c) => withAlpha(c, 0.35))
          : [colors.line]
        : unseen;
  const scale = ring / 70 > 1.2 ? 1.4 : 1;
  const px = STORY_RING_WIDTHS.find((w) => w.id === look.width)?.px ?? 3;
  const stroke = popRing && kind !== "seen" ? (px + 2) * scale : (kind === "seen" && look.seen === "gray" ? 1.5 : kind === "seen" ? Math.max(1.5, px - 1) : px) * scale;
  const r = SIZE / 2 - stroke / 2;
  const hidden = kind === "none" || (kind === "seen" && look.seen === "none");
  return (
    <View style={{ width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" }}>
      {hidden ? null : (
        <Svg width={SIZE} height={SIZE} style={{ position: "absolute", top: 0, left: 0 }}>
          {paint.length > 1 ? (
            <Defs>
              <LinearGradient id={gid} x1="0" y1="1" x2="1" y2="0">
                {paint.map((c, i) => (
                  <Stop key={`${c}-${i}`} offset={i / (paint.length - 1)} stopColor={c} />
                ))}
              </LinearGradient>
            </Defs>
          ) : null}
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={r} fill="none" strokeWidth={stroke} stroke={paint.length > 1 ? `url(#${gid})` : paint[0]} />
          {popRing && kind !== "seen" ? (
            <>
              <Circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - chipLine / 2} fill="none" strokeWidth={chipLine} stroke={skin.ink} />
              <Circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - stroke + chipLine / 2} fill="none" strokeWidth={chipLine} stroke={skin.ink} />
            </>
          ) : null}
        </Svg>
      )}
      <Avatar pubkey={pubkey} size={hidden ? avatar : Math.min(avatar, Math.round(SIZE - 2 * stroke - 4))} border={border} />
    </View>
  );
}

/** アイコンの上の小さな吹き出し（空の合図）。text がなければ薄い「合図」 */
function Bubble({ text, placeholder }: { text: string; placeholder?: boolean }) {
  return (
    <View
      pointerEvents="none"
      className="absolute left-0 right-0 top-0 items-center"
      style={{ zIndex: 2 }}
    >
      <View
        className={`max-w-[76px] flex-row items-center gap-[3px] rounded-[12px] border border-line px-[7px] py-[2px] ${placeholder ? "bg-chip" : "bg-panel"}`}
        style={{ boxShadow: "0 2px 6px rgba(40,20,60,0.12)" }}
      >
        {placeholder ? <Icon name="plus" size={10} tone="sub" weight={2.6} /> : null}
        <Txt tone={placeholder ? "sub" : "fg"} className="text-[10.5px] font-bold" numberOfLines={1}>
          {text}
        </Txt>
      </View>
    </View>
  );
}

function Name({ text, strong }: { text: string; strong: boolean }) {
  return (
    <Txt tone={strong ? "fg" : "sub"} className="text-center text-[11.5px]" numberOfLines={1} style={{ width: ITEM_W - 6 }}>
      {text}
    </Txt>
  );
}

/** いまの時刻（ミリ秒）。列ができた時刻と、人が並んだ時刻を比べる */
const nowMs = () => Date.now();
/** 列ができてからこれより後に並んだ人（見ているあいだに Kemuri・合図が届いた人）は、ぽんっと出す */
const SETTLE_MS = 3000;

/** フォローの人（けむり・合図のどちらか、または両方がある人） */
const Person = memo(function Person({ pubkey, ring, status, since }: { pubkey: string; ring?: StoryRing; status?: Status; since: number }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const kind = ringKind(ring);
  // 押すとアイコンがきゅっと縮み、離すとばねで戻る（Instagram のストーリーの丸のように）
  const squish = useSquish(MOTION.pressIcon);
  // 見ているあいだに新しく並んだ人は、ぽんっと出す（決めるのは並んだときの 1 回だけ）
  const [enter] = useState(() => (nowMs() - since > SETTLE_MS ? pubkey : null));
  const label = ring
    ? t("{name} の Kemuri {n} 件", { name, n: ring.stories.length }) + (ring.unseen ? t("（まだ見ていない）") : "") + (ring.close ? t("（親しい友達だけ）") : "")
    : t("{name} の合図：{text}", { name, text: status?.text ?? "" });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        feedback.tap();
        router.push(ring ? `/story/${pubkey}` : `/user/${pubkey}`);
      }}
      onLongPress={() =>
        openSheet({
          title: name,
          items: [
            { label: t("{name} のプロフィール", { name }), icon: "user", onPress: () => router.push(`/user/${pubkey}`) },
            {
              label: t("{name} の Kemuri をミュート", { name }),
              icon: "eye-off",
              hint: t("Kemuri の列に出なくなります（フォローはそのまま）。Kemuri の記録の画面で解除できます"),
              onPress: () => {
                setStoryMuted(pubkey, true);
                toast(t("Kemuri をミュートしました"));
              },
            },
          ],
        })
      }
      delayLongPress={450}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      // 横にすべらせはじめただけの指では縮めない
      unstable_pressDelay={60}
      className="items-center gap-[6px] pt-[16px]"
      style={{ width: ITEM_W }}
    >
      <Enter playKey={enter} kind="pop">
        <SquishView style={squish.style}>
          <Ringed pubkey={pubkey} kind={kind} />
        </SquishView>
      </Enter>
      {status ? <Bubble text={status.text} /> : null}
      <Name text={name} strong={kind === "unseen" || kind === "close"} />
    </Pressable>
  );
});

/** 先頭の自分。アイコンを押すと自分のけむり（なければ新しく上げる）、＋ で新しいけむり、吹き出しで合図 */
function Me({ me, ring, canSign }: { me: string; ring?: StoryRing; canSign: boolean }) {
  const { colors } = useTheme();
  const status = useStatus(me);
  const kind = ringKind(ring);
  const squish = useSquish(MOTION.pressIcon);
  const newStory = () => {
    feedback.tap();
    router.push("/story-new");
  };
  return (
    <View className="items-center gap-[6px] pt-[16px]" style={{ width: ITEM_W }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={ring ? t("あなた の Kemuri {n} 件", { n: ring.stories.length }) : t("Kemuri を上げる")}
        onPress={() => {
          if (!ring) return newStory();
          feedback.tap();
          router.push(`/story/${me}`);
        }}
        onLongPress={() =>
          openSheet({
            title: "Kemuri",
            items: [
              ...(canSign ? [{ label: t("新しい Kemuri を上げる"), icon: "plus" as const, onPress: newStory }] : []),
              { label: t("Kemuri の記録"), icon: "clock", hint: t("消えた Kemuri も、この端末で見返せます"), onPress: () => router.push("/story-archive") },
              ...(canSign ? [{ label: t("親しい友達を選ぶ"), icon: "heart" as const, onPress: () => router.push("/close-friends") }] : []),
            ],
          })
        }
        delayLongPress={450}
        onPressIn={squish.onPressIn}
        onPressOut={squish.onPressOut}
        unstable_pressDelay={60}
      >
        <SquishView style={squish.style}>
          <Ringed pubkey={me} kind={kind} />
        </SquishView>
      </Pressable>
      {canSign ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("新しい Kemuri を上げる")}
          hitSlop={6}
          onPress={newStory}
          className="absolute h-[24px] w-[24px] items-center justify-center rounded-full bg-accent"
          style={{ top: 16 + RING - 24, right: (ITEM_W - RING) / 2 - 2, borderWidth: 2.5, borderColor: colors.panel }}
        >
          <Icon name="plus" size={12} tone="panel" weight={3} />
        </Pressable>
      ) : null}
      {canSign ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={status ? t("いまの合図：{text}。押すと変える", { text: status.text }) : t("空に合図を上げる")}
          hitSlop={4}
          onPress={() => openStatusSheet(me)}
          className="absolute left-0 right-0 top-0"
          style={{ height: 22, zIndex: 3 }}
        >
          <Bubble text={status ? status.text : t("合図")} placeholder={!status} />
        </Pressable>
      ) : null}
      <Name text={t("あなた")} strong={false} />
    </View>
  );
}

type Item = { pubkey: string; ring?: StoryRing; status?: Status };

/**
 * 列に並べる人：けむりのある人と、合図を上げている人。
 * 並びは Instagram と同じく、まだ見ていない人 → 合図だけの人 → 見た人
 */
export function useStoryRow(): { me: string | null; canSign: boolean; mine?: StoryRing; items: Item[]; empty: boolean } {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const follows = useFollows();
  const authors = useMemo(() => [...new Set([...(me ? [me] : []), ...follows])], [follows, me]);
  const authorsKey = authors.join(",");
  useEffect(() => watchPublicStories(authorsKey ? authorsKey.split(",") : []), [authorsKey]);
  const set = useMemo(() => new Set(authors), [authors]);
  const rings = useStoryRings(set);
  const statuses = useLiveStatuses(set, 30);
  // 列の前のほうの人の、まだ見ていない最初のけむりの写真を先に読んでおく（押したらすぐ出るように）。少し待ってから
  const firstUnseen = useMemo(
    () =>
      rings
        .filter((r) => r.unseen && r.pubkey !== me)
        .slice(0, 5)
        .map((r) => r.stories.find((st) => !useStories.getState().seen[st.id]) ?? r.stories[0]),
    [rings, me],
  );
  useEffect(() => {
    const t = setTimeout(() => prefetchStories(firstUnseen), 1500);
    return () => clearTimeout(t);
  }, [firstUnseen]);
  return useMemo(() => {
    const byStatus = new Map(statuses.map((s) => [s.pubkey, s]));
    const mine = rings.find((r) => r.pubkey === me);
    const others = rings.filter((r) => r.pubkey !== me);
    const withRing = new Set(others.map((r) => r.pubkey));
    const item = (r: StoryRing): Item => ({ pubkey: r.pubkey, ring: r, status: byStatus.get(r.pubkey) });
    const items: Item[] = [
      ...others.filter((r) => r.unseen).map(item),
      ...statuses.filter((s) => s.pubkey !== me && !withRing.has(s.pubkey)).map((s) => ({ pubkey: s.pubkey, status: s })),
      ...others.filter((r) => !r.unseen).map(item),
    ].slice(0, 40);
    const showMe = !!me && (canSign || !!mine);
    return { me, canSign, mine, items, empty: !showMe && items.length === 0 };
  }, [rings, statuses, me, canSign]);
}

/** けむりの列（useStoryRow の中身を横に並べる） */
export function StoriesBar({ row }: { row: ReturnType<typeof useStoryRow> }) {
  countRender("StoriesBar");
  const { me, canSign, mine, items } = row;
  // 列ができた時刻（これより後に並んだ人だけ、ぽんっと出す）
  const [since] = useState(nowMs);
  return (
    <ScrollView
      scrollsToTop={false}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 2, paddingHorizontal: 8, paddingBottom: 10 }}
      accessibilityLabel={t("Kemuri（24 時間で消えるストーリー）")}
    >
      {me && (canSign || mine) ? <Me me={me} ring={mine} canSign={canSign} /> : null}
      {items.map((it) => (
        <Person key={it.pubkey} pubkey={it.pubkey} ring={it.ring} status={it.status} since={since} />
      ))}
    </ScrollView>
  );
}
