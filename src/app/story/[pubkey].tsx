// けむり（ストーリー）を見る画面。Instagram と同じ動き：
//   - 1 人のけむりを古い順に 6 秒ずつ送り、終わったら次の人のけむりへ。左を押すと戻る、右を押すと次へ
//   - 押しているあいだは止める（まわりの表示も隠す）。下へはらうと閉じる、横にはらうと次・前の人へ
//   - 返事は DM（NIP-17）で送る
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { useScreenWebKeys } from "@/hooks/useWebKeys";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { bytesToDataUri, fetchDecrypted } from "@/lib/upload";
import { displayName, relativeTime, snippet } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { sendDm } from "@/nostr/dm/store";
import { deleteStory, markStorySeen, useStories, useStoryRings, type Story } from "@/nostr/stories";

const STEP_MS = 6000;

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

/** 親しい友達だけのけむりの写真は暗号化してあるので、取ってきて端末の中で開く */
function useStoryImage(image: Story["image"]): string | null {
  const [st, setSt] = useState<{ url?: string; uri: string | null }>({ uri: null });
  useEffect(() => {
    if (!image?.key || !image.nonce) return;
    let alive = true;
    fetchDecrypted({ url: image.url, key: image.key, nonce: image.nonce, hash: image.hash })
      .then((bytes) => alive && setSt({ url: image.url, uri: bytesToDataUri(bytes, image.mime) }))
      .catch(() => alive && setSt({ url: image.url, uri: null }));
    return () => {
      alive = false;
    };
  }, [image]);
  if (!image) return null;
  if (!image.key) return image.url;
  return st.url === image.url ? st.uri : null;
}

function StoryBody({ story }: { story: Story }) {
  const uri = useStoryImage(story.image);
  if (story.image)
    return (
      <View className="flex-1 justify-center">
        <Image source={uri ? { uri } : undefined} style={{ width: "100%", height: "100%" }} contentFit="contain" accessibilityLabel={story.text ? `写真：${story.text}` : "写真"} />
        {story.text ? (
          <View className="absolute bottom-[24px] left-[16px] right-[16px] rounded-[16px] px-[14px] py-[10px]" style={{ backgroundColor: "rgba(0,0,0,0.45)" }}>
            <Txt className="text-[15px] leading-[22px]" style={{ color: "#fff" }}>
              {story.text}
            </Txt>
          </View>
        ) : null}
      </View>
    );
  return (
    <View className="flex-1 items-center justify-center px-[28px]" style={{ backgroundColor: "#ff7a2f" }}>
      <Txt round className="text-center text-[24px] leading-[36px]" style={{ color: "#fff" }}>
        {story.text}
      </Txt>
    </View>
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
  const ring = useStoryRings(only).find((r) => r.pubkey === pubkey);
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
  const [sending, setSending] = useState(false);
  const paused = typing || sending || held;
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
    if (story) markStorySeen(story.id);
  }, [story]);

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
      toast("DM で返事を送りました");
      setReply("");
      setTyping(false);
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

  // 押しているあいだは、まわりの表示を隠して写真だけを見せる
  const chrome = { opacity: held ? 0 : 1 };
  const opacity = drag.interpolate({ inputRange: [0, 300], outputRange: [1, 0.4], extrapolate: "clamp" });

  return (
    <Animated.View
      className="flex-1 bg-black"
      style={{ paddingTop: insets.top + 6, paddingBottom: insets.bottom, transform: [{ translateY: drag }], opacity }}
      accessibilityLabel="けむり"
      {...pan.panHandlers}
    >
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
            <Txt className="text-[11.5px]" style={{ color: "rgba(255,255,255,0.75)" }}>
              {relativeTime(story.createdAt)}
              {story.close ? " · 親しい友達だけ" : ""}
            </Txt>
          </View>
          {mine ? (
            <Pressable accessibilityRole="button" accessibilityLabel="このけむりを消す" hitSlop={8} onPress={remove} className="p-[6px]">
              <Icon name="trash" size={20} color="#fff" />
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel="閉じる" hitSlop={8} onPress={goBack} className="p-[6px]">
            <Icon name="close" size={22} color="#fff" />
          </Pressable>
        </View>
      </View>
      <View className="flex-1">
        <StoryBody story={story} />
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
      </View>
      {!mine ? (
        <View className="flex-row items-center gap-[8px] px-[12px] py-[10px]" style={chrome}>
          <TextInput
            value={reply}
            onChangeText={setReply}
            onFocus={() => setTyping(true)}
            onBlur={() => !reply && setTyping(false)}
            placeholder="けむりに返事（DM で届きます）"
            placeholderTextColor="rgba(255,255,255,0.6)"
            accessibilityLabel="けむりに返事"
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
      ) : null}
    </Animated.View>
  );
}
