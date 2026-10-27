// 広場：タイムラインの投稿を、人が集まって歩き回る 1 つの世界として見せる（ホームの「広場」）。
// ・投稿した人は、公開鍵ごとに 1 人のアバターになり、いちばん新しい投稿が頭の上の吹き出しになる
// ・人を押すと、自分のアバターがその人のところまで歩いていき、着いたら向かい合って会話のパネルが開く。
//   返信はそのまま Nostr に上がる（TalkPanel）
// ・ほかの人の動きは、この画面だけの演出（その人がいま広場にいる・操作しているわけではない）。画面にもそう書く
// 投稿をどこから持ってくるか（source）と、広場の描き方は分けてある。いまはホームのフィード（フォロー・日本語・リストなど）をそのまま渡す
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, BackHandler, Pressable, ScrollView, View, type GestureResponderEvent } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { useCampfires } from "@/components/home/Campfires";
import { Icon, type IconName } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { useAnyRelayConnected } from "@/hooks/useRelayCount";
import { useScreenWebKeys } from "@/hooks/useWebKeys";
import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { useOverlayOpen } from "@/lib/overlay";
import { onPlazaFx, type PlazaFx } from "@/lib/plazaFx";
import { useAccount } from "@/nostr/account";
import { countRender } from "@/nostr/diagnostics";
import { useMuteFilter } from "@/nostr/mute";
import { withAlpha } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { Campfire, PlazaGround, timeOfDay } from "./PlazaGround";
import {
  assignSlots,
  chooseBubbles,
  clampToGround,
  isSpoken,
  makeWorld,
  pickResidents,
  ringAround,
  SELF_SPEED,
  talkSpot,
  voicesOf,
  walkMs,
  WANDER_SPEED,
  wanderTarget,
  type Point,
} from "./plazaModel";
import { faceToward, moveBody, playFx, resetPlaza, usePlaza, type Body } from "./plazaStore";
import { Resident, type SelfSay } from "./Resident";
import { TalkPanel } from "./TalkPanel";

export type PlazaSource = {
  /** フィードの id（変わったら顔ぶれを選び直す） */
  key: string;
  /** 「フォロー」など。広場の名前に使う */
  label: string;
  events: NDKEvent[];
  /** 最初の読み込みが終わったか */
  ready: boolean;
};

type EmptyAction = { label: string; icon: IconName; onPress: () => void };

type Props = {
  source: PlazaSource;
  emptyText: string;
  emptyAction?: EmptyAction;
  emptySecondary?: EmptyAction;
};

/** 広場に住む人の数（スマホ・広い画面） */
const PEOPLE = 16;
const PEOPLE_WIDE = 20;
/** 一度に出す吹き出しの数 */
const BUBBLES = 8;
const BUBBLES_WIDE = 12;
/** 会話のパネルを右の列にする広さと、右の列の幅・下からのシートの高さ（広場の高さに対して） */
const SIDE_PANEL_WIDTH = 760;
const SIDE_PANEL = 360;
const PANEL_SHARE = 0.62;
const TICK_MS = 700;
/** 話の輪に集まる人の数 */
const RING = 4;

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function newBody(p: Point, patch: Partial<Body> = {}): Body {
  return { ...p, dur: 0, facing: 1, walking: false, arriveAt: 0, nextMoveAt: Date.now() + 800 + Math.random() * 4000, mode: "wander", ...patch };
}

/** 広場の上に重ねる小さな札 */
function Chip({ icon, label, onPress, tone = "fg", hint }: { icon: IconName; label: string; onPress?: () => void; tone?: "fg" | "accent" | "hot"; hint?: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      disabled={!onPress}
      className="h-[32px] flex-row items-center gap-[6px] rounded-full px-[11px]"
      style={{ backgroundColor: withAlpha(colors.panel, 0.92), borderWidth: 1, borderColor: colors.line }}
    >
      <Icon name={icon} size={14} tone={tone} weight={2.3} />
      <Txt tone={tone} className="text-[12px] font-bold" numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

export function Plaza({ source, emptyText, emptyAction, emptySecondary }: Props) {
  countRender("Plaza");
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const visible = useMuteFilter();
  const reduced = useReducedMotion();
  const online = useAnyRelayConnected();
  const now = useNow();
  const tod = timeOfDay(new Date(now * 1000));
  const [view, setView] = useState({ w: 0, h: 0 });
  const wideView = view.w >= 700;
  const sidePanel = view.w >= SIDE_PANEL_WIDTH;
  const max = wideView ? PEOPLE_WIDE : PEOPLE;

  // ほかの画面を開いているあいだ・アプリが裏にあるあいだは、歩くのも足踏みも止める
  const [focused, setFocused] = useState(true);
  const [appActive, setAppActive] = useState(AppState.currentState !== "background");
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => setAppActive(st === "active"));
    return () => sub.remove();
  }, []);
  const active = focused && appActive;

  const events = useMemo(() => source.events.filter(visible), [source.events, visible]);
  const voices = useMemo(() => voicesOf(events, me), [events, me]);
  const myLatest = useMemo(() => events.find((e) => e.pubkey === me && isSpoken(e)), [events, me]);

  const [talk, setTalk] = useState<{ pubkey: string | null } | null>(null);
  const [approach, setApproach] = useState<string | null>(null);
  const [say, setSay] = useState<SelfSay | null>(null);
  const talkWith = talk?.pubkey ?? approach;

  const world = useMemo(() => makeWorld(view.w, view.h, max), [view.w, view.h, max]);
  const residents = usePlaza((s) => s.residents);
  // 話題ごとの焚き火：いちばん盛り上がっている話題はまんなかの焚き火、2・3 番目は小さな焚き火。その話題で話した人は、その火の近くに住む
  const fires = useCampfires(events);
  const firePoints = useMemo(() => [world.fire, ...world.topicFires], [world]);

  // 顔ぶれ・持ち場・体（いる場所）を決めて、広場の置き場（usePlaza）に入れる。
  // 前の顔ぶれを土台に少しずつ変える（新着のたびに全員が入れ替わらない）。初めての顔ぶれはその場に、あとから来た人は広場の端から歩いてくる
  const residentsRef = useRef<string[]>([]);
  const lastSwapRef = useRef(0);
  const sourceRef = useRef(source.key);
  const slotsRef = useRef(new Map<string, number>());
  const placedWorld = useRef<typeof world | null>(null);
  const latestRef = useRef(new Map<string, number>());
  useEffect(() => {
    if (view.w === 0) return;
    if (sourceRef.current !== source.key) {
      sourceRef.current = source.key;
      residentsRef.current = [];
      slotsRef.current = new Map();
    }
    const latest = new Map([...voices.values()].map((v) => [v.pubkey, v.latestAt]));
    latestRef.current = latest;
    const t = Date.now();
    const picked = pickResidents(residentsRef.current, latest, max, t, lastSwapRef.current, talkWith);
    if (picked.swapped) lastSwapRef.current = t;
    const list = same(picked.list, residentsRef.current) ? residentsRef.current : picked.list;
    residentsRef.current = list;
    const prefer = new Map<string, Point>();
    const fireTags = fires.slice(0, firePoints.length).map((f) => f.tag.toLowerCase());
    for (const pk of list) {
      const tags = (voices.get(pk)?.posts[0]?.tags ?? []).filter((x) => x[0] === "t").map((x) => x[1]?.toLowerCase());
      const i = fireTags.findIndex((f) => tags.includes(f));
      if (i >= 0) prefer.set(pk, firePoints[i]);
    }
    const slots = assignSlots(slotsRef.current, list, world.slots, prefer);
    slotsRef.current = slots;
    const homes = Object.fromEntries([...slots.entries()].map(([pk, k]) => [pk, world.slots[k]]));
    const resized = placedWorld.current !== null && placedWorld.current !== world;
    const first = placedWorld.current === null;
    placedWorld.current = world;
    usePlaza.setState((s) => {
      const bodies: Record<string, Body> = {};
      for (const [pk, home] of Object.entries(homes)) {
        const prev = s.bodies[pk];
        if (prev && !resized) bodies[pk] = prev;
        else if (prev || first) bodies[pk] = newBody(home, { facing: home.x < world.width / 2 ? 1 : -1 });
        else bodies[pk] = newBody({ x: home.x < world.width / 2 ? 30 : world.width - 30, y: home.y }, { nextMoveAt: 0 });
      }
      if (me) bodies[me] = s.bodies[me] && !resized ? s.bodies[me] : newBody(world.start, { nextMoveAt: Infinity });
      return { residents: list, homes, world, bodies };
    });
  }, [voices, max, talkWith, source.key, world, fires, firePoints, me, view.w]);

  // 広場を離れたら、体と演出を片づける
  useEffect(() => resetPlaza, []);

  // 新しく話した人は、小さくジャンプする
  const lastPost = useRef(new Map<string, string>());
  useEffect(() => {
    const seen = lastPost.current;
    const firstRound = seen.size === 0;
    for (const pk of residents) {
      const id = voices.get(pk)?.posts[0]?.id;
      if (!id) continue;
      if (!firstRound && seen.has(pk) && seen.get(pk) !== id && active) playFx(pk, "hop");
      seen.set(pk, id);
    }
  }, [residents, voices, active]);

  // ぶらぶら歩く・着いたら止まる・吹き出しの重なりを直す（1 つのタイマーで、全員の分をまとめて）
  const talkRef = useRef<string | null>(null);
  useEffect(() => {
    talkRef.current = talkWith;
  }, [talkWith]);
  useEffect(() => {
    if (!active || view.w === 0) return;
    const tick = () => {
      const st = usePlaza.getState();
      const w = st.world;
      if (!w) return;
      const t = Date.now();
      let bodies = st.bodies;
      let changed = false;
      const put = (pk: string, b: Body) => {
        if (!changed) bodies = { ...bodies };
        changed = true;
        bodies[pk] = b;
      };
      for (const [pk, b] of Object.entries(st.bodies)) if (b.walking && b.arriveAt <= t) put(pk, { ...b, walking: false });
      const people = Object.entries(st.homes);
      if (!reduced) {
        const start = Math.floor(Math.random() * Math.max(1, people.length));
        let moved = 0;
        for (let k = 0; k < people.length && moved < 2; k++) {
          const [pk, home] = people[(start + k) % people.length];
          const b = bodies[pk];
          if (!b || b.mode !== "wander" || b.walking || b.nextMoveAt > t || Math.random() < 0.4) continue;
          const to = wanderTarget(home, w, Math.random);
          const dur = walkMs(b, to, WANDER_SPEED);
          put(pk, { ...b, ...to, dur, facing: to.x >= b.x ? 1 : -1, walking: true, arriveAt: t + dur, nextMoveAt: t + dur + 2500 + Math.random() * 6500 });
          moved++;
        }
      }
      const items = people
        .filter(([pk]) => bodies[pk])
        .map(([pk]) => ({ key: pk, x: bodies[pk].x, y: bodies[pk].y, at: latestRef.current.get(pk) ?? 0, pinned: pk === talkRef.current }));
      const picked = chooseBubbles(items, w.width >= 700 ? BUBBLES_WIDE : BUBBLES);
      const shownChanged = picked.size !== Object.keys(st.shown).length || [...picked].some((k) => !st.shown[k]);
      if (changed || shownChanged)
        usePlaza.setState({ bodies, ...(shownChanged ? { shown: Object.fromEntries([...picked].map((k) => [k, true as const])) } : {}) });
    };
    tick();
    const id = setInterval(tick, TICK_MS);
    return () => clearInterval(id);
  }, [active, reduced, view.w]);

  // カメラ：自分が歩くときは、行き先が見えるところへすべらせる
  const outer = useRef<ScrollView>(null);
  const inner = useRef<ScrollView>(null);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  // 会話のパネルを開いているあいだは、広場の下（右の列なら右）に、パネルの大きさだけ余白を足す。
  // 足さないと、広場の端のほうにいる人に話しかけたとき、2 人がパネルの下に隠れたまま、カメラをそれ以上すべらせられない
  const [cameraTick, setCameraTick] = useState(0);
  const cameraGoal = useRef<Point | null>(null);
  const padRef = useRef({ bottom: 0, right: 0 });
  const centerOn = useCallback(
    (p: Point, animated = true, panel = false) => {
      const v = viewRef.current;
      const w = usePlaza.getState().world;
      if (!w) return;
      const visH = panel && !sidePanel ? v.h * (1 - PANEL_SHARE) : v.h;
      const visW = panel && sidePanel ? v.w - SIDE_PANEL : v.w;
      const clamp = (n: number, hi: number) => Math.max(0, Math.min(Math.max(0, hi), n));
      outer.current?.scrollTo({ y: clamp(p.y - visH / 2 - 30, w.height + padRef.current.bottom - v.h), animated });
      inner.current?.scrollTo({ x: clamp(p.x - visW / 2, w.width + padRef.current.right - v.w), animated });
    },
    [sidePanel],
  );
  const centered = useRef(false);
  useEffect(() => {
    if (view.w === 0 || centered.current) return;
    centered.current = true;
    // ScrollView の中身の大きさが決まってから
    const id = setTimeout(() => centerOn(world.start, false), 30);
    return () => clearTimeout(id);
  }, [view.w, world, centerOn]);

  // 話しかけている相手・話の輪から、ぶらぶら歩くのに戻す
  const release = useCallback((except?: string | null) => {
    const t = Date.now();
    usePlaza.setState((s) => {
      let bodies = s.bodies;
      for (const [pk, b] of Object.entries(s.bodies)) {
        if (b.mode === "wander" || pk === except) continue;
        if (bodies === s.bodies) bodies = { ...s.bodies };
        bodies[pk] = { ...b, mode: "wander", nextMoveAt: t + 1200 + Math.random() * 2500 };
      }
      return bodies === s.bodies ? s : { bodies };
    });
  }, []);

  const approachTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gatherTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(
    () => () => {
      if (approachTimer.current) clearTimeout(approachTimer.current);
      gatherTimers.current.forEach(clearTimeout);
    },
    [],
  );

  /** 人を押した：自分がそこまで歩いて、着いたら向かい合って会話を開く。自分を押したら、広場で話す */
  const goTalk = useCallback(
    (pk: string) => {
      if (approachTimer.current) clearTimeout(approachTimer.current);
      gatherTimers.current.forEach(clearTimeout);
      feedback.tap();
      if (pk === me || !me) {
        release();
        setApproach(null);
        if (me) playFx(me, "hop");
        setTalk(pk === me ? { pubkey: null } : { pubkey: pk });
        return;
      }
      release(pk);
      const st = usePlaza.getState();
      const self = st.bodies[me];
      const other = st.bodies[pk];
      if (!self || !other) return;
      usePlaza.setState((s) => ({ bodies: { ...s.bodies, [pk]: { ...s.bodies[pk], mode: "held" } } }));
      const w = st.world;
      if (!w) return;
      const spot = talkSpot(self, other, w);
      const dur = reduced ? 0 : walkMs(self, spot, SELF_SPEED);
      moveBody(me, spot, dur, { mode: "held" });
      setTalk(null);
      setApproach(pk);
      // パネルの分の余白ができてから、2 人が見えるところへすべらせる（下の effect）
      cameraGoal.current = { x: (spot.x + other.x) / 2, y: spot.y };
      setCameraTick((n) => n + 1);
      approachTimer.current = setTimeout(() => {
        approachTimer.current = null;
        faceToward(me, other);
        faceToward(pk, spot);
        playFx(pk, "talk");
        setApproach(null);
        setTalk({ pubkey: pk });
      }, dur + 60);
    },
    [me, reduced, release],
  );

  const closeTalk = useCallback(() => {
    if (approachTimer.current) clearTimeout(approachTimer.current);
    approachTimer.current = null;
    gatherTimers.current.forEach(clearTimeout);
    setTalk(null);
    setApproach(null);
    release();
  }, [release]);

  // 会話を開いているあいだは、Android の戻るボタン・パソコンの Esc で会話だけを閉じる（下の画面には戻らない）
  const talking = !!talk || !!approach;
  const padBottom = talking && !sidePanel ? Math.round(view.h * PANEL_SHARE) : 0;
  const padRight = talking && sidePanel ? SIDE_PANEL : 0;
  useEffect(() => {
    padRef.current = { bottom: padBottom, right: padRight };
  }, [padBottom, padRight]);
  useEffect(() => {
    const goal = cameraGoal.current;
    if (!goal) return;
    cameraGoal.current = null;
    centerOn(goal, !reduced, true);
  }, [cameraTick, padBottom, padRight, centerOn, reduced]);
  useOverlayOpen(talking);
  useScreenWebKeys(
    (e) => {
      if (e.key !== "Escape" || !talking) return;
      closeTalk();
      return true;
    },
    { whileTyping: true },
  );
  useEffect(() => {
    if (!talking || !focused) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      closeTalk();
      return true;
    });
    return () => sub.remove();
  }, [talking, focused, closeTalk]);

  /** 広場の地面を押した：自分がそこへ歩く（話していたら終える） */
  const walkTo = useCallback(
    (e: GestureResponderEvent) => {
      if (!me) return;
      // Web 版はブラウザのクリックがそのまま届くので、locationX の代わりに offsetX（押したものの左上からの位置）を読む
      const ev = e.nativeEvent as GestureResponderEvent["nativeEvent"] & { offsetX?: number; offsetY?: number };
      const locationX = Number.isFinite(ev.locationX) ? ev.locationX : (ev.offsetX ?? NaN);
      const locationY = Number.isFinite(ev.locationY) ? ev.locationY : (ev.offsetY ?? NaN);
      if (!Number.isFinite(locationX) || !Number.isFinite(locationY)) return;
      closeTalk();
      const { bodies, world: w } = usePlaza.getState();
      const self = bodies[me];
      if (!self || !w) return;
      const to = clampToGround({ x: locationX, y: locationY }, w);
      moveBody(me, to, reduced ? 0 : walkMs(self, to, SELF_SPEED), { mode: "wander" });
    },
    [me, reduced, closeTalk],
  );

  // 会話に返信している人が広場にいれば、相手のまわりに集まって輪になる
  const onParticipants = useCallback(
    (pubkeys: string[]) => {
      const center = talk?.pubkey;
      if (!center || !me) return;
      gatherTimers.current.forEach(clearTimeout);
      gatherTimers.current = [];
      const st = usePlaza.getState();
      const c = st.bodies[center];
      const self = st.bodies[me];
      if (!c || !self || !st.world) return;
      const who = pubkeys.filter((pk) => pk !== center && st.homes[pk] && st.bodies[pk]).slice(0, RING);
      const spots = ringAround(c, who.length, self, st.world);
      who.forEach((pk, i) => {
        const b = usePlaza.getState().bodies[pk];
        if (!b) return;
        const dur = reduced ? 0 : walkMs(b, spots[i], WANDER_SPEED * 2);
        moveBody(pk, spots[i], dur, { mode: "gather" });
        gatherTimers.current.push(setTimeout(() => faceToward(pk, c), dur + 60));
      });
      // 話の中心の人は、自分と話の輪の人のほうを順に見る（いまは自分）
      faceToward(center, self);
    },
    [talk?.pubkey, me, reduced],
  );

  // リアクション・Zap が送れたら、その人のまわりに ♥ と ⚡（ほかの画面から戻ったときは、戻ってから出す）
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  const queued = useRef<PlazaFx[]>([]);
  useEffect(
    () =>
      onPlazaFx((fx) => {
        if (!activeRef.current) {
          queued.current.push(fx);
          return;
        }
        play(fx);
      }),
    [],
  );
  useEffect(() => {
    if (!active || queued.current.length === 0) return;
    const list = queued.current.filter((fx) => Date.now() - fx.at < 15_000);
    queued.current = [];
    // 画面が切り替わり終わってから
    const id = setTimeout(() => list.forEach(play), 350);
    return () => clearTimeout(id);
  }, [active]);

  const selfSay = say && (say.status !== "sent" || !myLatest || (myLatest.created_at ?? 0) * 1000 < say.at - 5000) ? say : null;
  const peopleNames = useUserProfilesStore((s) => (approach ? displayName(s.profiles.get(approach), approach) : ""));
  const talkPubkey = talk?.pubkey ?? null;
  const talkPosts = useMemo(() => (talkPubkey ? (voices.get(talkPubkey)?.posts ?? []) : []), [talkPubkey, voices]);
  const paused = !active;

  const empty = residents.length === 0;
  return (
    <View className="flex-1" style={{ backgroundColor: colors.page }} onLayout={(e) => setView({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {view.w > 0 ? (
        <ScrollView ref={outer} style={{ flex: 1 }} showsVerticalScrollIndicator={false} nestedScrollEnabled bounces={false} accessibilityLabel={`${source.label}の広場`}>
          <ScrollView ref={inner} horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled bounces={false} style={{ height: world.height + padBottom }}>
            <View style={{ width: world.width + padRight, height: world.height + padBottom }}>
              <View style={{ width: world.width, height: world.height }}>
                <PlazaGround world={world} tod={tod} />
                {/* 地面を押すと、自分がそこへ歩く */}
                <Pressable accessible={false} onPress={walkTo} style={{ position: "absolute", left: 0, top: 0, width: world.width, height: world.height }} />
                <Campfire p={world.fire} big paused={paused} />
                {fires.slice(1, 1 + world.topicFires.length).map((_, i) => (
                  <Campfire key={i} p={world.topicFires[i]} big={false} paused={paused} />
                ))}
                {fires.slice(0, firePoints.length).map((f, i) => (
                  <Pressable
                    key={f.tag}
                    accessibilityRole="link"
                    accessibilityLabel={`焚き火の話題 #${f.tag}、${f.people.length}人`}
                    onPress={() => router.push(`/tag/${encodeURIComponent(f.tag)}`)}
                    style={{ position: "absolute", left: firePoints[i].x - 60, top: firePoints[i].y + 8, width: 120, alignItems: "center", zIndex: Math.round(firePoints[i].y) + 2 }}
                  >
                    <View className="rounded-full px-[8px] py-[2px]" style={{ backgroundColor: withAlpha(colors.panel, 0.9) }}>
                      <Txt tone="accent" className="text-[11px] font-bold" numberOfLines={1}>
                        #{f.tag}
                      </Txt>
                    </View>
                  </Pressable>
                ))}
                {residents.map((pk) => (
                  <Resident key={pk} pubkey={pk} post={voices.get(pk)?.posts[0]} paused={paused} onPress={goTalk} />
                ))}
                {me ? <Resident key={`self-${me}`} pubkey={me} post={myLatest} self say={selfSay} paused={paused} onPress={goTalk} /> : null}
              </View>
            </View>
          </ScrollView>
        </ScrollView>
      ) : null}

      {/* 上の札：どの広場か・演出であること・自分へ戻る */}
      <View pointerEvents="box-none" style={{ position: "absolute", left: 10, right: 10, top: 10, flexDirection: "row", gap: 6, flexWrap: "wrap", zIndex: 99999 }}>
        <Chip
          icon="users"
          label={`${source.label}の広場 · ${residents.length} 人`}
          hint="押すと、広場のしくみの説明"
          onPress={() =>
            toast("投稿した人が、その投稿を吹き出しにして集まっています。ほかの人の姿と動きは演出で、いまその人が広場にいるわけではありません")
          }
        />
        {!online ? <Chip icon="server" tone="hot" label="リレーにつながっていません" /> : null}
        {approach ? <Chip icon="footprints" tone="accent" label={`${peopleNames} のところへ…`} /> : null}
        <View style={{ flex: 1 }} />
        {me ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="自分のところへ戻る"
            onPress={() => {
              const b = usePlaza.getState().bodies[me];
              if (b) centerOn(b, !reduced, !!talk);
            }}
            className="h-[32px] w-[32px] items-center justify-center rounded-full"
            style={{ backgroundColor: withAlpha(colors.panel, 0.92), borderWidth: 1, borderColor: colors.line }}
          >
            <Icon name="target" size={16} tone="fg" weight={2.3} />
          </Pressable>
        ) : null}
      </View>

      {empty && view.w > 0 ? (
        <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, top: 70, alignItems: "center", zIndex: 99998 }}>
          <View className="mx-[20px] max-w-[340px] items-center gap-[10px] rounded-[20px] p-[16px]" style={{ backgroundColor: withAlpha(colors.panel, 0.95), borderWidth: 1, borderColor: colors.line }}>
            <Icon name="flame" size={26} tone="accent" />
            <Txt className="text-center text-[13.5px] leading-[20px]">
              {source.ready ? emptyText : "広場に人が集まってきています…"}
            </Txt>
            {source.ready && emptyAction ? (
              <Pressable accessibilityRole="button" onPress={emptyAction.onPress} className="h-[36px] flex-row items-center gap-[6px] rounded-full bg-accent px-[14px]">
                <Icon name={emptyAction.icon} size={15} color="#ffffff" />
                <Txt className="text-[13px] font-bold" style={{ color: "#ffffff" }}>
                  {emptyAction.label}
                </Txt>
              </Pressable>
            ) : null}
            {source.ready && emptySecondary ? (
              <Pressable accessibilityRole="button" onPress={emptySecondary.onPress} className="h-[34px] flex-row items-center gap-[6px] rounded-full bg-chip px-[14px]">
                <Icon name={emptySecondary.icon} size={15} tone="fg" />
                <Txt className="text-[13px] font-bold">{emptySecondary.label}</Txt>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* 広場で話す（自分の吹き出しになり、Nostr に投稿される） */}
      {me && !talk ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="広場で話す"
          onPress={() => goTalk(me)}
          className="absolute bottom-[16px] right-[16px] h-[48px] flex-row items-center gap-[7px] rounded-full bg-accent px-[18px]"
          style={{ zIndex: 99999 }}
        >
          <Icon name="edit" size={18} color="#ffffff" weight={2.3} />
          <Txt className="text-[14px] font-bold" style={{ color: "#ffffff" }}>
            話す
          </Txt>
        </Pressable>
      ) : null}

      {talk ? (
        <TalkPanel key={talk.pubkey ?? "self"} pubkey={talk.pubkey} posts={talkPosts} wide={sidePanel} onClose={closeTalk} onSay={setSay} onParticipants={onParticipants} />
      ) : null}
    </View>
  );
}

/** 合図に合わせて、その人のまわりに演出を出す（広場にいない人の分は出さない） */
function play(fx: PlazaFx) {
  if (!usePlaza.getState().bodies[fx.pubkey]) return;
  if (fx.kind === "react") playFx(fx.pubkey, "heart", fx.label);
  else playFx(fx.pubkey, "zap");
}
