// スクラッチ投稿の銀の面：面をマス目に分け、こすったところのマスをはがす計算。画面の部品を持たない（tests/unit/scratchGrid.test.ts）。
// マスは最大 COLS_MAX × ROWS_MAX（一覧の行の中に置くので、部品の数を抑える）

export type ScratchGrid = { cols: number; rows: number; cellW: number; cellH: number };
export type Point = { x: number; y: number };

/** マスのだいたいの大きさ */
const CELL = 30;
const COLS_MIN = 6;
export const COLS_MAX = 12;
const ROWS_MIN = 2;
export const ROWS_MAX = 9;
/** 指の太さ（こすった線から、この半径のマスをはがす） */
export const RUB_RADIUS = 13;
/** こすった線を、この間隔で見る */
const STEP = 8;
/** 1 回の動きで見る点の数の上限（指が大きく飛んだときに、長いループにしない） */
const MAX_STEPS = 200;
/** この割合をはがしたら、全部めくれる */
export const REVEAL_AT = 0.5;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 面の大きさから、マス目を決める */
export function gridFor(width: number, height: number): ScratchGrid | null {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  const cols = clamp(Math.round(width / CELL), COLS_MIN, COLS_MAX);
  const rows = clamp(Math.round(height / CELL), ROWS_MIN, ROWS_MAX);
  return { cols, rows, cellW: width / cols, cellH: height / rows };
}

/**
 * from から to へこすった。通ったところのマスを cleared に印を付け、新しくはがした数を返す。
 * cleared は長さ cols × rows（行ごとに並べる）。面の外の点は数えない
 */
export function rubCells(grid: ScratchGrid, cleared: boolean[], from: Point, to: Point, radius = RUB_RADIUS): number {
  const { cols, rows, cellW, cellH } = grid;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (![from.x, from.y, dx, dy].every(Number.isFinite)) return 0;
  const steps = Math.min(MAX_STEPS, Math.max(1, Math.ceil(Math.hypot(dx, dy) / STEP)));
  let fresh = 0;
  for (let s = 0; s <= steps; s++) {
    const x = from.x + (dx * s) / steps;
    const y = from.y + (dy * s) / steps;
    const c0 = Math.max(0, Math.floor((x - radius) / cellW));
    const c1 = Math.min(cols - 1, Math.floor((x + radius) / cellW));
    const r0 = Math.max(0, Math.floor((y - radius) / cellH));
    const r1 = Math.min(rows - 1, Math.floor((y + radius) / cellH));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const i = r * cols + c;
        if (cleared[i]) continue;
        cleared[i] = true;
        fresh++;
      }
  }
  return fresh;
}

/** はがした割合 */
export function clearedRatio(grid: ScratchGrid, cleared: boolean[]): number {
  const total = grid.cols * grid.rows;
  let n = 0;
  for (let i = 0; i < total; i++) if (cleared[i]) n++;
  return total > 0 ? n / total : 0;
}

/**
 * 指を動かしはじめた向きから、こすっているのか（横）、一覧をスクロールしようとしているのか（縦）を決める。
 * まだ決められない（ほとんど動いていない）ときは null
 */
export function rubIntent(dx: number, dy: number, slop = 6): boolean | null {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return null;
  return Math.abs(dx) >= Math.abs(dy);
}
