// 広場のいまのようす（だれがどこにいて、どちらを向き、歩いているか）。
// 人ごとに自分の分だけを読む（usePlaza((s) => s.bodies[pubkey])）ので、1 人が歩いても、ほかの人は描き直さない
import { create } from "zustand";

import type { Point, World } from "./plazaModel";
import type { PlazaGroup } from "./plazaTopics";

export type Body = Point & {
  /** 今の場所まで歩くのにかける時間（ミリ秒。0 ならすぐ） */
  dur: number;
  /** 右を向いている（1）か、左（-1） */
  facing: 1 | -1;
  /** 歩いているあいだ（足踏みする） */
  walking: boolean;
  /** 着く時刻（Date.now()） */
  arriveAt: number;
  /** 次にぶらぶら歩き出す時刻 */
  nextMoveAt: number;
  /**
   * wander：ぶらぶら歩く／group：同じ話題の輪で話している（plazaTopics）／
   * held：自分が話しかけて止まっている／gather：自分との会話に返信した人が集まっている
   */
  mode: "wander" | "group" | "held" | "gather";
};

export type Fx = { id: number; kind: "heart" | "zap" | "repost" | "reply" | "talk" | "hop" | "nod"; label?: string };

type PlazaState = {
  /** 広場に住んでいる人（並びは変えない） */
  residents: string[];
  /** 人ごとの持ち場 */
  homes: Record<string, Point>;
  world: World | null;
  bodies: Record<string, Body>;
  /** 吹き出しを出す人（重なるものは小さな「…」にする） */
  shown: Record<string, true>;
  /** 話の輪（同じ話題の人の集まり）と、輪ごとの場所（world.spots の番号） */
  groups: PlazaGroup[];
  spotOf: Record<string, number>;
  /** 人ごとの、入っている輪（話題の印と色）。輪にいない人は入らない */
  circle: Record<string, { key: string; color: string }>;
  /** 輪ごとの、いま話している人（輪の看板にその人の言葉を出す） */
  speaking: Record<string, string>;
  /** 人ごとの、いま出している演出 */
  fx: Record<string, Fx | undefined>;
  /** 押してリアクションの札を開いている人（1 人だけ） */
  peek: string | null;
  /** 新しく来た・新しく話した人と、その印を消す時刻（Date.now()）。名札に「NEW」、吹き出しを先に出す */
  fresh: Record<string, number>;
};

const EMPTY: PlazaState = {
  residents: [],
  homes: {},
  world: null,
  bodies: {},
  shown: {},
  groups: [],
  spotOf: {},
  circle: {},
  speaking: {},
  fx: {},
  peek: null,
  fresh: {},
};
export const usePlaza = create<PlazaState>()(() => EMPTY);

/** 広場を離れたら片づける */
export function resetPlaza() {
  usePlaza.setState(EMPTY);
}

let fxSeq = 0;
/** 人のまわりに演出を出す（同じ人に続けて出すと、新しいものに替える） */
export function playFx(pubkey: string, kind: Fx["kind"], label?: string) {
  const fx = { id: ++fxSeq, kind, label };
  usePlaza.setState((s) => ({ fx: { ...s.fx, [pubkey]: fx } }));
  setTimeout(() => {
    usePlaza.setState((s) => (s.fx[pubkey]?.id === fx.id ? { fx: { ...s.fx, [pubkey]: undefined } } : s));
  }, kind === "zap" ? 1600 : kind === "nod" ? 700 : kind === "reply" || kind === "repost" ? 1500 : 1400);
}

/** 1 人を動かす（行き先・かける時間）。向きは歩く方向 */
export function moveBody(pubkey: string, to: Point, dur: number, patch: Partial<Body> = {}) {
  usePlaza.setState((s) => {
    const b = s.bodies[pubkey];
    if (!b) return s;
    const dx = to.x - b.x;
    const facing: 1 | -1 = Math.abs(dx) < 2 ? b.facing : dx > 0 ? 1 : -1;
    const now = Date.now();
    return {
      bodies: {
        ...s.bodies,
        [pubkey]: { ...b, ...to, dur, facing, walking: dur > 0, arriveAt: now + dur, ...patch },
      },
    };
  });
}

/** 向きだけ変える（話し相手の方を見る） */
export function faceToward(pubkey: string, target: Point) {
  usePlaza.setState((s) => {
    const b = s.bodies[pubkey];
    if (!b) return s;
    const facing: 1 | -1 = target.x >= b.x ? 1 : -1;
    return facing === b.facing ? s : { bodies: { ...s.bodies, [pubkey]: { ...b, facing } } };
  });
}
