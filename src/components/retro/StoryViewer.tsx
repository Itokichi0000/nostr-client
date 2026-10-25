// ストーリーを見る窓（Mac 版）。写真を大きく出し、6 秒ごとに次へ。下のスタンプの絵を押すとその写真に反応し、
// 返信は DM で届く（NIP-17）。← → でめくる・Space で止める・Esc で閉じる。マウスを乗せているあいだも止まる
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, TextInput, View, useWindowDimensions } from "react-native";

import { gradient } from "@/lib/gradient";
import { useWebKeys } from "@/hooks/useWebKeys";
import { useNow } from "@/lib/clock";
import { displayName, relativeTime } from "@/lib/format";
import { coverOf, mediaOf } from "@/lib/media";
import { useOverlayOpen } from "@/lib/overlay";
import { usePrefs } from "@/lib/prefs";
import { useAccount, useCanSign } from "@/nostr/account";
import { sendDm } from "@/nostr/dm/store";
import { useNoteStats } from "@/nostr/stats";
import { STAMPS } from "@/nostr/stamps";
import { closeStory, liveItems, storyPeople, useStories, type StoryItem } from "@/nostr/stories";
import { Avatar } from "../Avatar";
import { explainReadonly, reactWithChoice, runAction } from "../note/noteMenu";
import { FACE, INK_SUB, PICKED, PRESSED, RAISED, SUNKEN } from "./bevel";
import { DotText, RetroButton, RetroWindow } from "./Retro";
import { StampArt } from "./RetroStamps";

/** 1 枚を見せる時間 */
const STORY_MS = 6000;
const TICK_MS = 100;

/** 写真の下に並べるスタンプ（のろしスタンプ＋♥） */
const TRAY = [...STAMPS.map((s) => ({ label: `:${s.shortcode}:`, stamp: s, caption: s.label })), { label: "♥", stamp: undefined, caption: "いいね" }];

function caption(text: string): string {
  return text.replace(/(https?|nostr):\S+/g, "").replace(/\s+/g, " ").trim();
}

function Progress({ count, index, ratio }: { count: number; index: number; ratio: number }) {
  return (
    <View style={{ flexDirection: "row", gap: 3, paddingHorizontal: 4, paddingTop: 5 }}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ flex: 1, height: 8, backgroundColor: "#ffffff", boxShadow: SUNKEN, padding: 2 }}>
          <View style={{ height: "100%", width: `${i < index ? 100 : i === index ? Math.round(ratio * 100) : 0}%`, backgroundColor: "#e8601c" }} />
        </View>
      ))}
    </View>
  );
}

function StampTray({ item }: { item: StoryItem }) {
  const stats = useNoteStats(item.id);
  const canSign = useCanSign();
  const mine = stats.likedByMe ? (stats.myReaction ?? "+") : null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 4, paddingVertical: 6 }}>
      {TRAY.map((t) => {
        const picked = mine === t.label || (t.label === "♥" && mine === "+");
        return (
          <Pressable
            key={t.label}
            accessibilityRole="button"
            accessibilityLabel={`${t.caption} を送る`}
            onPress={() => (canSign ? reactWithChoice(item.event, { label: t.label, stamp: t.stamp }) : explainReadonly())}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
              width: 62,
              height: 62,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: picked ? PICKED : hovered ? FACE : "transparent",
              boxShadow: picked || pressed ? PRESSED : hovered ? RAISED : "none",
              transform: [{ scale: hovered ? 1.08 : 1 }],
            })}
          >
            <StampArt label={t.label} size={50} />
          </Pressable>
        );
      })}
    </View>
  );
}

function Reply({ item, name, onFocus, onBlur }: { item: StoryItem; name: string; onFocus: () => void; onBlur: () => void }) {
  const [text, setText] = useState("");
  const canSign = useCanSign();
  const send = () => {
    const body = text.trim();
    if (!body) return;
    if (!canSign) return explainReadonly();
    setText("");
    runAction(() => sendDm(item.pubkey, `${body}\n\n↩ ストーリーへの返信 nostr:${item.event.encode()}`), `${name} さんに DM で返信しました`);
  };
  return (
    <View style={{ flexDirection: "row", gap: 4, paddingHorizontal: 4, paddingBottom: 4 }}>
      <View style={{ flex: 1, backgroundColor: "#ffffff", boxShadow: SUNKEN, paddingHorizontal: 8, justifyContent: "center", height: 30 }}>
        <TextInput
          value={text}
          onChangeText={setText}
          onFocus={onFocus}
          onBlur={onBlur}
          onSubmitEditing={send}
          placeholder={`${name} さんに DM で返信…`}
          placeholderTextColor={INK_SUB}
          accessibilityLabel="ストーリーに DM で返信"
          className="font-dot"
          style={{ fontSize: 13, color: "#000000", outlineStyle: "none" } as object}
        />
      </View>
      <RetroButton label="送る" a11y="DM で返信を送る" onPress={send} disabled={!text.trim()} />
    </View>
  );
}

function Viewer({ pubkey, index }: { pubkey: string; index: number }) {
  const me = useAccount((s) => s.pubkey);
  const byPerson = useStories((s) => s.byPerson);
  const seen = usePrefs((s) => s.seenStories);
  const markSeen = usePrefs((s) => s.markStorySeen);
  const profile = useProfileValue(pubkey);
  const now = useNow();
  const { width, height } = useWindowDimensions();
  // 古いものから順に見る
  const items = useMemo(() => [...liveItems(byPerson[pubkey])].reverse(), [byPerson, pubkey]);
  const item = items[Math.min(index, items.length - 1)];
  // 見せている時間（めくったら 0 から。どの写真の時間かを一緒に持つ）
  const [tick, setTick] = useState({ id: "", ms: 0 });
  const elapsed = item && tick.id === item.id ? tick.ms : 0;
  const [paused, setPaused] = useState(false);
  const [hover, setHover] = useState(false);
  const [typing, setTyping] = useState(false);
  const stopped = paused || hover || typing;
  // 見る順番を、開いたときの並びで固定する（見たものが後ろに回って、同じ人をもう一度見ないように）
  const [order] = useState(() => storyPeople(byPerson, me, seen).map((p) => p.pubkey));
  useOverlayOpen(true);

  const go = (d: number) => {
    const next = index + d;
    if (next >= 0 && next < items.length) return useStories.setState({ viewing: { pubkey, index: next } });
    // その人の最初より前・最後より後は、前・次の人へ
    const at = order.indexOf(pubkey);
    const other = order[at + (d > 0 ? 1 : -1)];
    const otherItems = other ? liveItems(useStories.getState().byPerson[other]) : [];
    if (!other || otherItems.length === 0) return closeStory();
    useStories.setState({ viewing: { pubkey: other, index: d > 0 ? 0 : otherItems.length - 1 } });
  };
  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });

  const itemId = item?.id;
  useEffect(() => {
    if (itemId) markSeen(itemId);
  }, [itemId, markSeen]);

  useEffect(() => {
    if (stopped || !itemId) return;
    const id = setInterval(() => setTick((t) => ({ id: itemId, ms: (t.id === itemId ? t.ms : 0) + TICK_MS })), TICK_MS);
    return () => clearInterval(id);
  }, [stopped, itemId]);

  useEffect(() => {
    if (elapsed >= STORY_MS) goRef.current(1);
  }, [elapsed]);

  useWebKeys((e) => {
    if (e.key === "Escape") return (closeStory(), true);
    if (e.key === "ArrowRight") return (go(1), true);
    if (e.key === "ArrowLeft") return (go(-1), true);
    if (e.key === " ") return (setPaused((p) => !p), true);
  });

  if (!item) return null;
  const name = pubkey === me ? "あなた" : displayName(profile, pubkey);
  const cover = coverOf(item.event);
  const videos = mediaOf(item.event).videos.length;
  const text = caption(item.event.content);
  const winWidth = Math.min(600, width - 80);
  const imageHeight = Math.max(240, Math.min(620, height - 330));
  const openPost = () => {
    closeStory();
    router.push(`/thread/${item.id}`);
  };

  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, zIndex: 950, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10, 6, 20, 0.72)" }}>
      <Pressable accessibilityLabel="ストーリーを閉じる" onPress={closeStory} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
      <RetroWindow
        title={`ストーリー — ${name}`}
        icon={<Avatar pubkey={pubkey} size={16} />}
        onMaximize={openPost}
        maximizeLabel="投稿を開く"
        onClose={closeStory}
        closeLabel="ストーリーを閉じる"
        style={{ width: winWidth }}
        status={[
          stopped ? "‖ 止めています（Space で再開）" : "← → でめくる · Space で止める · Esc で閉じる",
          relativeTime(item.at, now),
          `${index + 1} / ${items.length}`,
        ]}
      >
        <Progress count={items.length} index={index} ratio={Math.min(1, elapsed / STORY_MS)} />
        <View onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} style={{ margin: 4, height: imageHeight, backgroundColor: "#000000", boxShadow: SUNKEN }}>
          {cover ? (
            <Image
              source={cover.url}
              placeholder={cover.meta?.blurhash ? { blurhash: cover.meta.blurhash } : undefined}
              style={{ flex: 1 }}
              contentFit="contain"
              transition={0}
              accessibilityLabel={cover.meta?.alt ?? `${name}の写真`}
            />
          ) : null}
          {/* 左右の 3 分の 1 を押すとめくる（真ん中は投稿を開く） */}
          <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, flexDirection: "row" }}>
            <Pressable accessibilityRole="button" accessibilityLabel="前へ" onPress={() => go(-1)} style={{ flex: 1 }} />
            <Pressable accessibilityRole="button" accessibilityLabel="投稿を開く" onPress={openPost} style={{ flex: 1 }} />
            <Pressable accessibilityRole="button" accessibilityLabel="次へ" onPress={() => go(1)} style={{ flex: 1 }} />
          </View>
          {videos > 0 ? (
            <View pointerEvents="none" style={{ position: "absolute", left: 10, top: 10, paddingHorizontal: 6, backgroundColor: "rgba(0,0,0,0.6)" }}>
              <DotText style={{ color: "#ffffff" }}>▶ 動画 — 真ん中を押すと再生</DotText>
            </View>
          ) : null}
          {text ? (
            <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: 10, ...gradient("linear-gradient(transparent, rgba(0,0,0,0.75))") }}>
              <DotText numberOfLines={3} style={{ color: "#ffffff", fontSize: 14, lineHeight: 20 }}>
                {text}
              </DotText>
            </View>
          ) : null}
        </View>
        <StampTray item={item} />
        <View style={{ flexDirection: "row", gap: 4, paddingHorizontal: 4, paddingBottom: 4 }}>
          <RetroButton label="‹ 前" a11y="前のストーリー" onPress={() => go(-1)} />
          <RetroButton label={paused ? "▶ 再生" : "‖ 止める"} a11y={paused ? "再生する" : "止める"} onPress={() => setPaused((p) => !p)} />
          <RetroButton label="次 ›" a11y="次のストーリー" onPress={() => go(1)} />
          <View style={{ flex: 1 }} />
          {pubkey !== me ? (
            <RetroButton
              a11y="この写真に Zap を送る"
              onPress={() => {
                closeStory();
                router.push({ pathname: "/zap", params: { event: item.id } });
              }}
            >
              <DotText style={{ color: "#8a3409" }}>⚡ Zap</DotText>
            </RetroButton>
          ) : null}
          <RetroButton label="投稿を開く" a11y="投稿を開く" onPress={openPost} />
        </View>
        {pubkey !== me ? <Reply item={item} name={name} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} /> : null}
      </RetroWindow>
    </View>
  );
}

/** ストーリーの窓（見ているときだけ出す） */
export function StoryViewerHost() {
  const viewing = useStories((s) => s.viewing);
  return viewing ? <Viewer pubkey={viewing.pubkey} index={viewing.index} /> : null;
}
