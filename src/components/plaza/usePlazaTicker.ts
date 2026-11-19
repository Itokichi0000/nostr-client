// 広場の 1 つのタイマー：ぶらぶら歩く・着いたら止まる・話の輪で順に話す・吹き出しの重なりを直す。
// 人ごとにタイマーを持たせず、全員の分をここでまとめて動かす（体は plazaStore に入れ、React の state に位置を持たない）
import { useEffect, useRef, type RefObject } from "react";

import { BUBBLES, BUBBLES_WIDE, SPEAK_MS, TICK_MS } from "./plazaConfig";
import { chooseBubbles, dist, WANDER_SPEED, walkMs, wanderTarget, type Point } from "./plazaModel";
import { playFx, usePlaza, type Body } from "./plazaStore";

/**
 * active のあいだだけ動かす（ほかの画面・アプリが裏なら止める）。
 * 返すのは、いま話しかけている相手（talkRef。札・返信の訪問がこれを見て、その人を動かさない）
 */
export function usePlazaTicker({
  active,
  reduced,
  viewW,
  talkWith,
  focus,
  latestRef,
}: {
  active: boolean;
  reduced: boolean;
  viewW: number;
  talkWith: string | null;
  /** 下の「いまの声」から選んだ人（吹き出しを先に出す） */
  focus: { pubkey: string } | null;
  /** 人ごとの、いちばん新しい投稿の時刻（usePlazaPlacement） */
  latestRef: RefObject<Map<string, number>>;
}) {

  // ぶらぶら歩く・着いたら止まる・吹き出しの重なりを直す（1 つのタイマーで、全員の分をまとめて）
  const talkRef = useRef<string | null>(null);
  const focusRef = useRef<string | null>(null);
  // 話の輪ごとの、いま話している人と、次の人に替わる時刻
  const speakerRef = useRef(new Map<string, { pk: string; until: number }>());
  useEffect(() => {
    talkRef.current = talkWith;
  }, [talkWith]);
  useEffect(() => {
    focusRef.current = focus?.pubkey ?? null;
  }, [focus]);
  useEffect(() => {
    if (!active || viewW === 0) return;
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
      const centerOf = (pk: string) => {
        const c = st.circle[pk];
        const k = c ? st.spotOf[c.key] : undefined;
        return k === undefined ? null : w.spots[k];
      };
      // 着いたら止まる（話の輪の人は、輪のまんなかを向く）
      for (const [pk, b] of Object.entries(st.bodies)) {
        if (!b.walking || b.arriveAt > t) continue;
        const c = b.mode === "group" ? centerOf(pk) : null;
        put(pk, { ...b, walking: false, ...(c && Math.abs(c.x - b.x) > 4 ? { facing: c.x > b.x ? 1 : -1 } : {}) });
      }
      // 話の輪に入った人は、輪の立つところへ歩く（自分と話していた人も、会話を閉じたらここで戻る）
      for (const pk of Object.keys(st.circle)) {
        const b = bodies[pk];
        const home = st.homes[pk];
        if (!b || !home || b.mode !== "group" || b.walking || dist(b, home) < 3) continue;
        const dur = reduced ? 0 : walkMs(b, home, WANDER_SPEED * 1.8);
        put(pk, { ...b, ...home, dur, walking: dur > 0, arriveAt: t + dur, facing: Math.abs(home.x - b.x) < 2 ? b.facing : home.x > b.x ? 1 : -1 });
      }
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
      // 話の輪：1 人ずつ順に話す。話す人は輪のまんなかを、聞いている人は話す人を向き、ときどきうなずく
      const speaking: Point[] = [];
      const speakers = new Set<string>();
      const speakingNow: Record<string, string> = {};
      for (const g of st.groups) {
        const k = st.spotOf[g.key];
        if (k === undefined) continue;
        const center = w.spots[k];
        const here = g.members.filter((pk) => bodies[pk]?.mode === "group" && !bodies[pk].walking);
        if (here.length === 0) continue;
        let cur = speakerRef.current.get(g.key);
        if (!cur || !here.includes(cur.pk) || t >= cur.until) {
          const from = cur ? g.members.indexOf(cur.pk) : Math.floor(Math.random() * g.members.length);
          const nextPk = g.members.map((_, i) => g.members[(from + 1 + i) % g.members.length]).find((pk) => here.includes(pk)) ?? here[0];
          cur = { pk: nextPk, until: t + SPEAK_MS + Math.random() * 1600 };
          speakerRef.current.set(g.key, cur);
          const speaker = bodies[nextPk];
          for (const pk of here) {
            const b = bodies[pk];
            const target = pk === nextPk ? center : speaker;
            if (Math.abs(target.x - b.x) < 4) continue;
            const facing: 1 | -1 = target.x > b.x ? 1 : -1;
            if (facing !== b.facing) put(pk, { ...b, facing });
          }
          if (!reduced) {
            playFx(nextPk, "hop");
            const listeners = here.filter((pk) => pk !== nextPk);
            if (listeners.length > 0) playFx(listeners[Math.floor(Math.random() * listeners.length)], "nod");
          }
        }
        speakers.add(cur.pk);
        speaking.push(bodies[cur.pk]);
        speakingNow[g.key] = cur.pk;
      }
      for (const key of speakerRef.current.keys()) if (!st.groups.some((g) => g.key === key)) speakerRef.current.delete(key);
      const speakingChanged =
        Object.keys(speakingNow).length !== Object.keys(st.speaking).length || Object.entries(speakingNow).some(([k, pk]) => st.speaking[k] !== pk);
      // 吹き出し：話の輪で話している人はいつも（頭の上の小さな印。言葉は輪の看板に出す）。ほかの人は、新しく話した人から重ならないものだけ
      const items = people
        .filter(([pk]) => bodies[pk] && !(st.circle[pk] && bodies[pk].mode === "group"))
        .map(([pk]) => ({
          key: pk,
          x: bodies[pk].x,
          y: bodies[pk].y,
          at: latestRef.current.get(pk) ?? 0,
          // 話しかけている人・いまの声から選んだ人・新しく来た（話した）人は、重なっても先に出す
          pinned: pk === talkRef.current || pk === focusRef.current || (st.fresh[pk] ?? 0) > t,
        }));
      const picked = chooseBubbles(items, w.width >= 700 ? BUBBLES_WIDE : BUBBLES, speaking);
      for (const pk of speakers) picked.add(pk);
      if (focusRef.current && bodies[focusRef.current]) picked.add(focusRef.current);
      const shownChanged = picked.size !== Object.keys(st.shown).length || [...picked].some((k) => !st.shown[k]);
      // 「NEW」の印は、時間が来たら外す
      const stale = Object.keys(st.fresh).filter((k) => st.fresh[k] <= t);
      if (changed || shownChanged || speakingChanged || stale.length > 0)
        usePlaza.setState({
          bodies,
          ...(shownChanged ? { shown: Object.fromEntries([...picked].map((k) => [k, true as const])) } : {}),
          ...(speakingChanged ? { speaking: speakingNow } : {}),
          ...(stale.length > 0 ? { fresh: Object.fromEntries(Object.entries(st.fresh).filter(([, until]) => until > t)) } : {}),
        });
    };
    tick();
    const id = setInterval(tick, TICK_MS);
    return () => clearInterval(id);
  }, [active, reduced, viewW, latestRef]);
  return talkRef;
}
