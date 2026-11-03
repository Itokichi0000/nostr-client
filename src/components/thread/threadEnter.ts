// スレッドの行を、いつ・どう動かして出すかを決める（画面の部品は持たない）。
// - 開いたときにもう見えていた行（一覧から開いた投稿など）は動かさない。読み込み中の印のあとに出た最初の中身は、そのままふわっと出す（遅らせない）
// - あとから届いた返信・根の投稿・開いた「＋N 件の返信」は、下から浮かび上がる（Enter の rise）。いくつか一緒に届いたら、上から順に少しずつ遅らせる（最初の数件だけ）
// - スクロールで出てきた行（届いてからしばらくたった行）・使い回された行は動かさない（同じ行を出し直すたびに動かない）
// 一覧の行に置くのは 1 回きりの Enter だけ（動かないあいだはふつうの入れもの。10-63 章）
import { ENTRANCE, STAGGER, staggerDelay } from "../motionTokens";

/**
 * key は Enter の playKey（替わると 1 回動く）、delay は動きはじめるまでの遅れ。
 * 動きの種類は行ごとに替えない（iPhone・Android の Enter は、はじめに置いたときの種類のまま動くので、使い回される行は同じ種類にする）
 */
export type EnterPlan = { key: string; delay: number } | null;

/** はじめに見えていた行の印（届いた時刻の代わり） */
const INITIAL = 0;
/** 届いてからこれより後にはじめて描いた行（スクロールで出てきた行）は動かさない */
const ARRIVAL_MS = 900;
/** 同じ行を描き直しても、このあいだは同じ答えを返す（動いている途中で止めない。浮かぶ動きと遅れが収まる長さ） */
const HOLD_MS = 1500;
/** 1 回の到着で動かす行の数（それより後ろは動かさない。たいてい画面の外） */
const BATCH_MAX = STAGGER.maxSteps + 2;

type Row = { event: { id: string } };

export type ThreadEntrance = {
  rows: readonly Row[] | null;
  ids: Set<string>;
  /** 行が一覧に入った時刻（はじめから見えていたものは INITIAL） */
  born: Map<string, number>;
  decided: Map<string, { at: number; born: number; plan: EnterPlan }>;
  batch: { start: number; n: number };
  /** はじめて中身を描いた時刻 */
  firstAt: number;
};

export function createThreadEntrance(): ThreadEntrance {
  return { rows: null, ids: new Set(), born: new Map(), decided: new Map(), batch: { start: 0, n: 0 }, firstAt: 0 };
}

/** 一覧が替わったら、新しく入った行に時刻を付ける（描くとき・押したときに、まとめて 1 回だけ比べる） */
function note(store: ThreadEntrance, rows: readonly Row[], now: number) {
  if (store.rows === rows) return;
  const first = store.rows === null;
  if (first) store.firstAt = now;
  const ids = new Set<string>();
  for (const r of rows) {
    const id = r.event.id;
    ids.add(id);
    if (first) store.born.set(id, INITIAL);
    else if (!store.ids.has(id)) store.born.set(id, now);
  }
  store.rows = rows;
  store.ids = ids;
}

/**
 * この行の出し方。rows は描いている一覧（スレッドの画面が渡す同じ配列）、top は根・開いた投稿（深さ 0）。
 * waited：開いたときは何も出ていなかった（読み込み中の印のあとに中身が出た）
 */
export function planEnter(store: ThreadEntrance, rows: readonly Row[], id: string, top: boolean, waited: boolean): EnterPlan {
  const now = Date.now();
  note(store, rows, now);
  const born = store.born.get(id) ?? INITIAL;
  const hit = store.decided.get(id);
  if (hit && hit.born === born) return now - hit.at < HOLD_MS ? hit.plan : null;
  let plan: EnterPlan = null;
  if (born === INITIAL) {
    // 読み込み中の印から中身へ：ふわっと入れ替える（順に遅らせない。待たせない）。はじめは画面の外で、あとからスクロールで出てきた行は動かさない
    if (waited && now - store.firstAt < ARRIVAL_MS && store.batch.n < BATCH_MAX) {
      store.batch.n += 1;
      plan = { key: `${id}:in`, delay: 0 };
    }
  } else if (now - born < ARRIVAL_MS) {
    if (top) plan = { key: `${id}:${born}`, delay: 0 };
    else {
      // 少しのあいだに続けて届いたものは 1 つの到着として、上から順に遅らせる
      if (now - store.batch.start > ENTRANCE.initialWindowMs) store.batch = { start: now, n: 0 };
      if (store.batch.n < BATCH_MAX) {
        plan = { key: `${id}:${born}`, delay: staggerDelay(store.batch.n) };
        store.batch.n += 1;
      }
    }
  }
  store.decided.set(id, { at: now, born, plan });
  return plan;
}
