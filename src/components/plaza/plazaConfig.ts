// 広場の決めごとの数（人数・吹き出しの数・時間）と、体（Body）を作る・戻す小さな関数（画面の部品を持たない）。
// 数を変えるときはここだけを直す（Plaza.tsx と、そこから分けたフックが読む）
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import type { Point } from "./plazaModel";
import type { Body, usePlaza } from "./plazaStore";

export type PlazaSource = {
  /** フィードの id（変わったら顔ぶれを選び直す） */
  key: string;
  /** フォローの人の広場か、日本語のリレーの人の広場か（上の切り替え・既読の印に使う） */
  kind: "follow" | "japanese";
  /** 「フォロー」など。広場の名前に使う */
  label: string;
  events: NDKEvent[];
  /** 最初の読み込みが終わったか */
  ready: boolean;
  /**
   * 反応の数を、広場に出ている投稿の分だけ聞く（useNoteFeed の statsByView）。渡すと、フィードの全部（150〜300 件）の数は聞かない
   */
  statsByView?: (getWindow: () => string[]) => () => void;
};

/** 広場に住む人の数（スマホ・広い画面） */
export const PEOPLE = 16;
export const PEOPLE_WIDE = 20;
/** 吹き出しにするかもしれない人（いまいる人のほか、新しく話した順にこれだけ。署名を確かめるのはこの人たちの投稿だけ） */
export const CANDIDATE_AUTHORS = 36;
/** 話の輪に入っていない人の吹き出しを、一度に出す数（輪で話している人の分は別） */
export const BUBBLES = 4;
export const BUBBLES_WIDE = 7;
/** 話の輪の数・1 つの輪の人数（スマホ・広い画面） */
export const GROUPS = 4;
export const GROUPS_WIDE = 6;
export const GROUP_SIZE = 5;
export const GROUP_SIZE_WIDE = 6;
/** 話の輪を組み替えるのは、この間をあけて（新着のたびに人が歩き回らないように） */
export const REGROUP_MS = 20_000;
/** 話の輪で、1 人が話す長さ（次の人に順番が回る） */
export const SPEAK_MS = 4200;
/** 会話のパネルを右の列にする広さと、右の列の幅・下からのシートの高さ（広場の高さに対して） */
export const SIDE_PANEL_WIDTH = 760;
export const SIDE_PANEL = 360;
export const PANEL_SHARE = 0.62;
export const TICK_MS = 700;
/** 話の輪に集まる人の数 */
export const RING = 4;
/** 新しく来た・新しく話した人に「NEW」を付けておく時間 */
export const FRESH_MS = 25_000;
/** 広場を開いた時刻より、これだけ前に書かれた投稿までは「新しく話した」とみなす（時計のずれ） */
export const FRESH_SKEW_SEC = 60;
/** 「いまの声」から選んだ投稿を、吹き出しに出しておく時間 */
export const FOCUS_MS = 9000;
/** 返信しに歩いてきた人が、そこにいる時間 */
export const VISIT_MS = 9000;
/** リアクションの札を、何もしなければ閉じるまで */
export const PEEK_MS = 10_000;
/** いまの声に並べる数 */
export const STRIP_MAX = 30;

type PlazaSnapshot = ReturnType<typeof usePlaza.getState>;

/** 札・返信の訪問で止めていた人を、元の動き（話の輪・ぶらぶら）に戻す。止めていなければ null */
export function restoredBody(s: PlazaSnapshot, pk: string, t: number): Body | null {
  const b = s.bodies[pk];
  if (!b || (b.mode !== "held" && b.mode !== "gather")) return null;
  return s.circle[pk] ? { ...b, mode: "group" } : { ...b, mode: "wander", nextMoveAt: t + 1200 + Math.random() * 2500 };
}

export const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function newBody(p: Point, patch: Partial<Body> = {}): Body {
  return { ...p, dur: 0, facing: 1, walking: false, arriveAt: 0, nextMoveAt: Date.now() + 800 + Math.random() * 4000, mode: "wander", ...patch };
}
