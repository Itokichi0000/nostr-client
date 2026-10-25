// スタンプ帳.exe（Mac 版のレトロ表示のスタンプの選び方）と、スタンプを送った瞬間に画面に舞う演出
import { useEffect, useState } from "react";
import { Animated, Easing, Pressable, ScrollView, View } from "react-native";

import { useWebKeys } from "@/hooks/useWebKeys";
import { useOverlayOpen } from "@/lib/overlay";
import { usePrefs } from "@/lib/prefs";
import { closeStampBook, useStampBook } from "@/lib/stampBook";
import { endBurst, useBursts, type Burst } from "@/lib/stampBurst";
import { unreact } from "@/nostr/actions";
import { useMyLists } from "@/nostr/lists";
import { useNoteStats } from "@/nostr/stats";
import { STAMPS } from "@/nostr/stamps";
import { EmojiPicker, savedChoice, type EmojiChoice } from "../EmojiPicker";
import { reactWithChoice, runAction } from "../note/noteMenu";
import { FACE, PRESSED, RAISED, SUNKEN } from "./bevel";
import { DotText, RetroButton, RetroWindow, Tooltip } from "./Retro";
import { StampArt } from "./RetroStamps";

/** 「ことば」のスタンプ（文字のリアクションとして送る。ほかのアプリでも文字で見える） */
const WORDS = ["かわいい", "天才", "わかる", "すごい", "えらい", "おつかれ", "ありがとう", "ほしい", "尊い", "最高"];

type Tab = "noroshi" | "recent" | "words" | "all";
const TABS: { id: Tab; label: string }[] = [
  { id: "noroshi", label: "のろし" },
  { id: "recent", label: "最近" },
  { id: "words", label: "ことば" },
  { id: "all", label: "絵文字" },
];

function BigCell({ choice, caption, onPick }: { choice: EmojiChoice; caption?: string; onPick: (c: EmojiChoice) => void }) {
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${caption ?? choice.label} を送る`}
      onPress={() => onPick(choice)}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={({ pressed }) => ({
        width: 104,
        height: 104,
        alignItems: "center",
        justifyContent: "center",
        gap: 2,
        backgroundColor: hover ? FACE : "#ffffff",
        boxShadow: pressed ? PRESSED : hover ? RAISED : "none",
      })}
    >
      <StampArt label={choice.label} url={choice.stamp?.uri ?? choice.custom?.url} size={68} />
      {caption ? <DotText style={{ fontSize: 12 }}>{caption}</DotText> : null}
    </Pressable>
  );
}

function Book() {
  const event = useStampBook((s) => s.event)!;
  const stats = useNoteStats(event.id);
  const recents = usePrefs((s) => s.recentEmojis);
  const customs = useMyLists((s) => s.emojis);
  const [tab, setTab] = useState<Tab>("noroshi");
  useOverlayOpen(true);
  useWebKeys((e) => {
    if (e.key === "Escape") {
      closeStampBook();
      return true;
    }
  });
  const pick = (choice: EmojiChoice) => {
    closeStampBook();
    reactWithChoice(event, choice);
  };

  let body;
  if (tab === "all") {
    body = <EmojiPicker onPick={pick} selected={stats.likedByMe ? (stats.myReaction ?? "+") : undefined} height={360} />;
  } else {
    const list: { choice: EmojiChoice; caption?: string }[] =
      tab === "noroshi"
        ? [...STAMPS.map((s) => ({ choice: { label: `:${s.shortcode}:`, stamp: s }, caption: s.label })), ...customs.map((c) => ({ choice: { label: `:${c.shortcode}:`, custom: c }, caption: c.shortcode }))]
        : tab === "recent"
          ? recents.map((r) => ({ choice: savedChoice(r) }))
          : WORDS.map((w) => ({ choice: { label: w } }));
    body = (
      <ScrollView style={{ height: 360 }} contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", gap: 4, padding: 8 }}>
        {list.length === 0 ? <DotText style={{ padding: 12 }}>まだありません。のろしのタブから選んでください</DotText> : null}
        {list.map((x, i) => (
          <BigCell key={`${x.choice.label}-${i}`} choice={x.choice} caption={x.caption} onPick={pick} />
        ))}
      </ScrollView>
    );
  }

  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, zIndex: 900, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0, 0, 0, 0.18)" }}>
      <Pressable accessibilityLabel="スタンプ帳を閉じる" onPress={closeStampBook} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
      <RetroWindow
        title="スタンプ帳.exe"
        onClose={closeStampBook}
        closeLabel="スタンプ帳を閉じる"
        style={{ width: 500 }}
        status={["押すとすぐ送ります · Esc で閉じる", `${STAMPS.length + customs.length} 個`]}
      >
        <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 2, paddingHorizontal: 4, paddingTop: 6 }}>
          {TABS.map((t) => (
            <RetroButton key={t.id} role="tab" selected={tab === t.id} down={tab === t.id} label={t.label} a11y={t.label} onPress={() => setTab(t.id)} style={{ paddingHorizontal: 14 }} />
          ))}
          <View style={{ flex: 1 }} />
          {stats.likedByMe ? (
            <RetroButton
              label="取り消す"
              a11y="送ったスタンプを取り消す"
              onPress={() => {
                closeStampBook();
                runAction(() => unreact(event), "取り消しました");
              }}
            />
          ) : null}
        </View>
        <View style={{ margin: 4, backgroundColor: "#ffffff", boxShadow: SUNKEN }}>{body}</View>
      </RetroWindow>
    </View>
  );
}

/** スタンプ帳.exe（開いている投稿があるときだけ出す） */
export function StampBookHost() {
  const open = useStampBook((s) => s.event !== null);
  return open ? <Book /> : null;
}

/** 送ったスタンプが画面の右下から舞い上がる */
function BurstView({ burst }: { burst: Burst }) {
  const [t] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(t, { toValue: 1, duration: 1300, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(() => endBurst(burst.id));
  }, [t, burst.id]);
  const rise = t.interpolate({ inputRange: [0, 1], outputRange: [40, -160] });
  const fade = t.interpolate({ inputRange: [0, 0.15, 0.75, 1], outputRange: [0, 1, 1, 0] });
  const grow = t.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0.5, 1.15, 1] });
  const shown = burst.label === "♥" ? "❤️" : burst.label;
  return (
    <View pointerEvents="none" style={{ position: "absolute", right: 120, bottom: 120, width: 260, height: 300 }}>
      {[
        { x: 70, size: 128, delay: 0, turn: "-10deg" },
        { x: 10, size: 64, delay: 0.1, turn: "12deg" },
        { x: 180, size: 52, delay: 0.2, turn: "-4deg" },
      ].map((p, i) => (
        <Animated.View
          key={i}
          style={{
            position: "absolute",
            left: p.x,
            bottom: 40 + i * 30,
            opacity: fade,
            transform: [{ translateY: rise }, { scale: grow }, { rotate: p.turn }],
          }}
        >
          <StampArt label={burst.label} url={burst.url} size={p.size} />
        </Animated.View>
      ))}
      <Animated.View style={{ position: "absolute", left: 40, bottom: 0, opacity: fade }}>
        <Tooltip style={{ position: "relative" }}>
          <DotText style={{ fontSize: 13 }}>+1 {shown.startsWith(":noroshi_") ? (STAMPS.find((s) => `:${s.shortcode}:` === shown)?.label ?? shown) : shown} を送りました</DotText>
        </Tooltip>
      </Animated.View>
    </View>
  );
}

export function StampBurstLayer() {
  const bursts = useBursts((s) => s.bursts);
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, zIndex: 800 }}>
      {bursts.map((b) => (
        <BurstView key={b.id} burst={b} />
      ))}
    </View>
  );
}
