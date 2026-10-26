// ホームのいちばん上のけむり（ストーリー）の列。Instagram と同じ形：
//   - 先頭は自分（＋ で新しいけむり）。まだ見ていないけむりのある人は、アイコンのまわりがグラデーションの輪で灯る。
//     親しい友達だけのけむりは緑の輪、見たけむりは細い灰色の輪
//   - 空の合図（NIP-38）は、アイコンの上の小さな吹き出し（Instagram のメモと同じ置き方）。自分の吹き出しを押すと合図を変える
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useEffect, useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { openStatusSheet } from "@/components/statusSheet";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { useSvgId } from "@/lib/svgId";
import { useAccount, useCanSign } from "@/nostr/account";
import { countRender } from "@/nostr/diagnostics";
import { useLiveStatuses, useStatus, type Status } from "@/nostr/status";
import { useStoryRings, watchPublicStories, type StoryRing } from "@/nostr/stories";
import { useTheme } from "@/theme/ThemeProvider";

/** アイコンの大きさ・輪の外の大きさ・1 人ぶんの幅 */
const AVATAR = 60;
const RING = 70;
const ITEM_W = 78;
/** 列の高さ（吹き出しのぶんの上の余白・輪・名前・下の余白）。縮めるときに使う */
export const STORIES_ROW_HEIGHT = 16 + RING + 6 + 16 + 10;

/** まだ見ていないけむりの輪（Instagram の色を、Noroshi の炎の色に寄せたもの） */
const GRADIENT = ["#ffd166", "#ff8a3d", "#ff5268", "#d6337f"];
/** 親しい友達だけのけむりの輪 */
const CLOSE_GREEN = "#1fbf5f";

export type RingKind = "unseen" | "close" | "seen" | "none";

export const ringKind = (r: StoryRing | undefined): RingKind => (!r ? "none" : !r.unseen ? "seen" : r.close ? "close" : "unseen");

/** アイコンと、そのまわりの輪（プロフィールでは大きくして使う） */
export function Ringed({
  pubkey,
  kind,
  avatar = AVATAR,
  ring = RING,
  border,
}: {
  pubkey: string;
  kind: RingKind;
  avatar?: number;
  ring?: number;
  border?: "panel";
}) {
  const RING = ring;
  const { colors } = useTheme();
  const gid = useSvgId("story");
  const stroke = (kind === "seen" ? 1.5 : 2.5) * (ring / 70 > 1.2 ? 1.4 : 1);
  const r = RING / 2 - stroke / 2;
  return (
    <View style={{ width: RING, height: RING, alignItems: "center", justifyContent: "center" }}>
      {kind === "none" ? null : (
        <Svg width={RING} height={RING} style={{ position: "absolute", top: 0, left: 0 }}>
          {kind === "unseen" ? (
            <Defs>
              <LinearGradient id={gid} x1="0" y1="1" x2="1" y2="0">
                {GRADIENT.map((c, i) => (
                  <Stop key={c} offset={i / (GRADIENT.length - 1)} stopColor={c} />
                ))}
              </LinearGradient>
            </Defs>
          ) : null}
          <Circle
            cx={RING / 2}
            cy={RING / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
            stroke={kind === "unseen" ? `url(#${gid})` : kind === "close" ? CLOSE_GREEN : colors.line}
          />
        </Svg>
      )}
      <Avatar pubkey={pubkey} size={avatar} border={border} />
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

/** フォローの人（けむり・合図のどちらか、または両方がある人） */
const Person = memo(function Person({ pubkey, ring, status }: { pubkey: string; ring?: StoryRing; status?: Status }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const kind = ringKind(ring);
  const label = ring
    ? `${name} のけむり ${ring.stories.length} 件${ring.unseen ? "（まだ見ていない）" : ""}${ring.close ? "（親しい友達だけ）" : ""}`
    : `${name} の合図：${status?.text ?? ""}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        feedback.tap();
        router.push(ring ? `/story/${pubkey}` : `/user/${pubkey}`);
      }}
      className="items-center gap-[6px] pt-[16px]"
      style={{ width: ITEM_W }}
    >
      <Ringed pubkey={pubkey} kind={kind} />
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
  const newStory = () => {
    feedback.tap();
    router.push("/story-new");
  };
  return (
    <View className="items-center gap-[6px] pt-[16px]" style={{ width: ITEM_W }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={ring ? `あなた のけむり ${ring.stories.length} 件` : "けむりを上げる"}
        onPress={() => {
          if (!ring) return newStory();
          feedback.tap();
          router.push(`/story/${me}`);
        }}
      >
        <Ringed pubkey={me} kind={kind} />
      </Pressable>
      {canSign ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="新しいけむりを上げる"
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
          accessibilityLabel={status ? `いまの合図：${status.text}。押すと変える` : "空に合図を上げる"}
          hitSlop={4}
          onPress={() => openStatusSheet(me)}
          className="absolute left-0 right-0 top-0"
          style={{ height: 22, zIndex: 3 }}
        >
          <Bubble text={status ? status.text : "合図"} placeholder={!status} />
        </Pressable>
      ) : null}
      <Name text="あなた" strong={false} />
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
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 2, paddingHorizontal: 8, paddingBottom: 10 }}
      accessibilityLabel="けむり（24 時間で消えるストーリー）"
    >
      {me && (canSign || mine) ? <Me me={me} ring={mine} canSign={canSign} /> : null}
      {items.map((it) => (
        <Person key={it.pubkey} pubkey={it.pubkey} ring={it.ring} status={it.status} />
      ))}
    </ScrollView>
  );
}
