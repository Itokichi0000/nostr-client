// はらう・引く動きの手ざわりの計算（部品を持たない。tests/unit/gesturePhysics.test.ts）。
// どのはらう動き（ホームのタブ・DM の行と吹き出し・知らせ・メニュー・写真・Kemuri）も、ここで同じ決まりにそろえる：
// - 引き取る条件：はっきり動いた（12px）・その向きがもう片方の 2 倍（指の取り合いを増やさない）
// - 境目より先・動けない向きは、ゴムのように重くなる（iOS のスクロールの端と同じ式。ぴたっと止めない）
// - 離したとき、指の速さから「止まるはずの位置」を出して決める（短く速くはじいても決まる）。逆へはじき戻したら戻す
// - 離したときの速さを、そのあとのばね・抜けていく動きに引き継ぐ（指から離れた瞬間に速さが途切れない）
// - 境目の触覚は 1 回だけ（境目の上でふるえる指で何度も鳴らない：戻るのは少し手前まで戻ったとき）
// 速さはすべて PanResponder の vx・vy（px/ms）

/** 引き取るまでに動く距離（px） */
export const CLAIM_MIN = 12;
/** 引き取る向きが、もう片方の何倍か */
export const CLAIM_RATIO = 2;

/** 主な向き（main）にはっきり動き、もう片方（cross）の ratio 倍より大きいか */
export function claims(main: number, cross: number, min: number = CLAIM_MIN, ratio: number = CLAIM_RATIO): boolean {
  return Math.abs(main) >= min && Math.abs(main) >= Math.abs(cross) * ratio;
}

/**
 * ゴムのような伸び（iOS の UIScrollView の端と同じ式）。動かした量 offset を、上限 dimension に近づくほど重くして返す。
 * はじめの重さ（傾き）は c。どれだけ引いても dimension をこえない
 */
export function rubberBand(offset: number, dimension: number, c: number = 0.55): number {
  if (dimension <= 0) return 0;
  const d = Math.abs(offset);
  return Math.sign(offset) * (1 - 1 / ((d * c) / dimension + 1)) * dimension;
}

/** limit までは指どおり、その先は room だけゴムのように伸びる */
export function resist(offset: number, limit: number, room: number): number {
  const d = Math.abs(offset);
  if (d <= limit) return offset;
  return Math.sign(offset) * (limit + rubberBand(d - limit, room, 0.55));
}

/** 指を離したあと、その速さのまま減速したら止まるはずの位置（iOS の「投げた先」の求め方。rate は 1 ms ごとの減り方） */
export function projected(distance: number, velocity: number, rate: number = 0.99): number {
  return distance + (velocity * rate) / (1 - rate);
}

/** これより速く逆へはじき戻したら、境目を越えていても戻す（px/ms） */
const REVERSE_V = 0.25;

/**
 * 離したときに決まるか（となりへ移る・閉じる・操作する）。
 * 止まるはずの位置が境目をこえていれば決まる。逆向きにはじき戻したとき・ほとんど動いていないときは決まらない
 */
export function commits(distance: number, velocity: number, threshold: number, minDistance: number = 24): boolean {
  if (Math.abs(distance) < minDistance) return false;
  if (Math.sign(velocity) === -Math.sign(distance) && Math.abs(velocity) > REVERSE_V) return false;
  const end = projected(distance, velocity);
  return Math.sign(end) === Math.sign(distance) && Math.abs(end) >= threshold;
}

/** ばね（React Native の Animated・Reanimated）に渡す速さ（px/s）。速すぎる値で暴れないよう上限を付ける */
export function springVelocity(velocity: number, scale: number = 1): number {
  const v = velocity * 1000 * scale;
  return Math.max(-6000, Math.min(6000, v));
}

/**
 * 抜けていく動き（閉じる・画面の外へ）の長さ（ms）。指の速さのまま抜けていくように、残りの距離と速さから決める。
 * 減速して止まる曲線（out）で動かすので、はじめの速さが平均の 2 倍になる分を数に入れる
 */
export function exitDuration(remaining: number, velocity: number, min: number = 140, max: number = 300): number {
  const v = Math.max(Math.abs(velocity), 0.6);
  const t = (2 * Math.abs(remaining)) / v;
  return Math.round(Math.max(min, Math.min(max, t)));
}

/**
 * 境目を越えたか（触覚を 1 回だけ返すための状態）。越えたら true、戻るのは境目より margin だけ手前まで戻ったとき。
 * 境目の上で指がふるえても、何度も「コトッ」としない
 */
export function armedAt(wasArmed: boolean, distance: number, threshold: number, margin: number = 10): boolean {
  const d = Math.abs(distance);
  return wasArmed ? d >= threshold - margin : d >= threshold;
}
