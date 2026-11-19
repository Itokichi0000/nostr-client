// 広場の顔ぶれ・話の輪・持ち場・体（いる場所）を決めて、広場の置き場（usePlaza）に入れるフック。
// 前の結果を土台に少しずつ変える（新着のたびに全員が入れ替わらない）。計算は plazaModel・plazaTopics、ここはつなぐだけ
import { useEffect, useRef, useState } from "react";

import {
  FRESH_MS,
  FRESH_SKEW_SEC,
  GROUP_SIZE,
  GROUP_SIZE_WIDE,
  GROUPS,
  GROUPS_WIDE,
  newBody,
  REGROUP_MS,
  same,
} from "./plazaConfig";
import { arcPositions, assignSlots, pickResidents, WANDER_SPEED, walkMs, type Point, type Voice, type World } from "./plazaModel";
import { moveBody, usePlaza, type Body } from "./plazaStore";
import { assignSpots, GROUP_COLORS, groupTopics, onlyGrows, pruneGroups, sameGroups, topicCandidates, type PlazaGroup } from "./plazaTopics";

/**
 * 広場に住む人を決めて置く。返すのは、人ごとのいちばん新しい投稿の時刻（ぶらぶら歩くタイマーが吹き出しの順に使う）
 */
export function usePlazaPlacement({
  viewW,
  sourceKey,
  voices,
  max,
  talkWith,
  world,
  wideView,
  me,
  reduced,
  openedAt,
}: {
  viewW: number;
  sourceKey: string;
  voices: Map<string, Voice>;
  max: number;
  talkWith: string | null;
  world: World;
  wideView: boolean;
  me: string | null;
  reduced: boolean;
  openedAt: number;
}) {
  // 顔ぶれ・話の輪・持ち場・体（いる場所）を決めて、広場の置き場（usePlaza）に入れる。
  // 前の顔ぶれを土台に少しずつ変える（新着のたびに全員が入れ替わらない）。初めての顔ぶれはその場に、あとから来た人は広場の端から歩いてくる。
  // 同じ話題の人は話の輪（plazaTopics）の弧に立つ。輪の組み替えは REGROUP_MS ごと（それより早い変化は、時間が来てから）
  const residentsRef = useRef<string[]>([]);
  const lastSwapRef = useRef(0);
  const sourceRef = useRef(sourceKey);
  const slotsRef = useRef(new Map<string, number>());
  const placedWorld = useRef<World | null>(null);
  const latestRef = useRef(new Map<string, number>());
  const groupsRef = useRef<PlazaGroup[]>([]);
  const groupAtRef = useRef(0);
  const spotsRef = useRef(new Map<string, number>());
  const [regroupAt, setRegroupAt] = useState(0);
  useEffect(() => {
    if (viewW === 0) return;
    if (sourceRef.current !== sourceKey) {
      sourceRef.current = sourceKey;
      residentsRef.current = [];
      slotsRef.current = new Map();
      groupsRef.current = [];
      spotsRef.current = new Map();
    }
    const latest = new Map([...voices.values()].map((v) => [v.pubkey, v.latestAt]));
    latestRef.current = latest;
    const t = Date.now();
    const picked = pickResidents(residentsRef.current, latest, max, t, lastSwapRef.current, talkWith);
    if (picked.swapped) lastSwapRef.current = t;
    const list = same(picked.list, residentsRef.current) ? residentsRef.current : picked.list;
    residentsRef.current = list;

    // 話の輪
    const maxGroups = Math.min(world.spots.length, wideView ? GROUPS_WIDE : GROUPS);
    const next = groupTopics(topicCandidates(voices, list), groupsRef.current, maxGroups, wideView ? GROUP_SIZE_WIDE : GROUP_SIZE);
    let groupList = pruneGroups(groupsRef.current, list);
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (!sameGroups(next, groupList)) {
      const wait = REGROUP_MS - (t - groupAtRef.current);
      // 人が加わるだけ・新しい輪ができるだけなら、すぐ。輪をほどく・人が移るときは、間をあけてから
      if (groupList.length === 0 || wait <= 0 || onlyGrows(next, groupList)) {
        groupList = next;
        groupAtRef.current = t;
      } else {
        // 組み替えは時間が来てから（新着が来なくても、そのときにもう一度ここを通す）
        timer = setTimeout(() => setRegroupAt(Date.now()), wait + 50);
      }
    } else {
      // 同じ輪のまま、吹き出しにする投稿だけ新しいものに
      const fresh = new Map(next.map((g) => [g.key, g]));
      groupList = groupList.map((g) => ({ ...g, posts: fresh.get(g.key)?.posts ?? g.posts }));
    }
    groupsRef.current = groupList;
    const spots = assignSpots(groupList, spotsRef.current, maxGroups);
    spotsRef.current = spots;
    const circle: Record<string, { key: string; color: string }> = {};
    const homes: Record<string, Point> = {};
    for (const g of groupList) {
      const s = spots.get(g.key);
      if (s === undefined) continue;
      arcPositions(world.spots[s], g.members.length, world).forEach((pos, i) => {
        homes[g.members[i]] = pos;
        circle[g.members[i]] = { key: g.key, color: GROUP_COLORS[s % GROUP_COLORS.length] };
      });
    }
    const loners = list.filter((pk) => !circle[pk]);
    const slots = assignSlots(slotsRef.current, loners, world.slots);
    slotsRef.current = slots;
    for (const [pk, k] of slots) homes[pk] = world.slots[k];

    const resized = placedWorld.current !== null && placedWorld.current !== world;
    const first = placedWorld.current === null;
    placedWorld.current = world;
    const arrivals: string[] = [];
    usePlaza.setState((s) => {
      const bodies: Record<string, Body> = {};
      for (const [pk, home] of Object.entries(homes)) {
        const prev = s.bodies[pk];
        const inCircle = !!circle[pk];
        const center = inCircle ? world.spots[spots.get(circle[pk].key) ?? 0] : null;
        const facing: 1 | -1 = center ? (home.x <= center.x ? 1 : -1) : home.x < world.width / 2 ? 1 : -1;
        if (prev && !resized) {
          // 自分と話している人はそのまま（会話を閉じたら輪に戻る）。輪に入った人・抜けた人は、歩いて移る（ぶらぶら歩くタイマーが動かす）
          if (prev.mode === "held" || prev.mode === "gather") bodies[pk] = prev;
          else if (inCircle) bodies[pk] = prev.mode === "group" ? prev : { ...prev, mode: "group" };
          else bodies[pk] = prev.mode === "group" ? { ...prev, mode: "wander", nextMoveAt: t + 300 } : prev;
        } else if (prev || first) bodies[pk] = newBody(home, { facing, mode: inCircle ? "group" : "wander" });
        else {
          // あとから来た人は、広場の端（近いほう）から入ってくる。名札に「NEW」
          bodies[pk] = newBody({ x: home.x < world.width / 2 ? 30 : world.width - 30, y: home.y }, { nextMoveAt: t + 2500, mode: inCircle ? "group" : "wander" });
          arrivals.push(pk);
        }
      }
      if (me) bodies[me] = s.bodies[me] && !resized ? s.bodies[me] : newBody(world.start, { nextMoveAt: Infinity });
      const newcomers = arrivals.filter((pk) => (latest.get(pk) ?? 0) >= openedAt - FRESH_SKEW_SEC);
      const fresh = newcomers.length > 0 ? { ...s.fresh, ...Object.fromEntries(newcomers.map((pk) => [pk, t + FRESH_MS])) } : s.fresh;
      return { residents: list, homes, world, bodies, groups: groupList, spotOf: Object.fromEntries(spots), circle, fresh };
    });
    // 入ってきた人は、端に描かれてから持ち場まで歩く（話の輪の人は、ぶらぶら歩くタイマーが輪へ歩かせる）。
    // 作り直しで取り消さない（そのときの体を見て動かすので、遅れて動いても困らない）
    if (arrivals.length > 0)
      setTimeout(() => {
          const st = usePlaza.getState();
          for (const pk of arrivals) {
            const b = st.bodies[pk];
            const home = st.homes[pk];
            if (!b || !home || b.mode !== "wander") continue;
            const dur = reduced ? 0 : walkMs(b, home, WANDER_SPEED * 1.8);
            moveBody(pk, home, dur, { nextMoveAt: Date.now() + dur + 3000 + Math.random() * 5000 });
          }
        }, 80);
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [voices, max, talkWith, sourceKey, world, wideView, me, viewW, regroupAt, reduced, openedAt]);
  return latestRef;
}
