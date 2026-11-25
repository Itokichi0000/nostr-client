// Kemuri を作る画面の計算（部品を持たない。tests/unit/storyEdit.test.ts が Node でそのまま読む）。
// 置いたもの（文字・ステッカー）を指で動かす・2 本指で大きさと回転を変える・ゴミ箱へ運ぶ、見本の大きさ、手描きの紙の大きさ。
// 座標は Kemuri の画面の左上を 0、右下を 1000（nostr/storyStickers.ts の STORY_COORD）。大きさは %（50〜300）
import { SCALE_MAX, SCALE_MIN, STORY_COORD } from "../../../nostr/storyStickers";

/** 手描きの紙の大きさ（縦 16:9。lib/doodleCodec.ts の MAX_SIDE 2000 の内側） */
export const INK_SHEET = { w: 900, h: 1600 } as const;

/** 見本の縦横の比（幅 / 高さ） */
export const STORY_ASPECT = 9 / 16;

/** 置いたものの位置・大きさ・回転 */
export type Placement = { x: number; y: number; scale: number; rotate: number };

/** 手の動き：動いた量（px）・大きさの倍率・回した角度（度） */
export type Gesture = { dx: number; dy: number; factor: number; turn: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 角度を -180〜180 にそろえる */
export function normalizeAngle(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a < -180) a += 360;
  return a === -180 ? 180 : a;
}

/** 2 本の指のあいだの長さ */
export function touchDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** 2 本の指を結ぶ線の向き（度） */
export function touchAngle(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

/**
 * 2 本指の動きを、大きさの倍率と回した角度にする（はじめの長さ・向きとくらべる）。
 * はじめの長さがほとんどないとき（指が重なっていた）は、大きさを変えない
 */
export function pinchOf(start: { dist: number; angle: number }, now: { dist: number; angle: number }): { factor: number; turn: number } {
  const factor = start.dist > 4 ? now.dist / start.dist : 1;
  return { factor: Number.isFinite(factor) && factor > 0 ? factor : 1, turn: normalizeAngle(now.angle - start.angle) };
}

/** 大きさの倍率を、置いたものの大きさ（%）の範囲に収まる倍率にする（見た目の動きと、離したときの値をそろえる） */
export function clampFactor(scale: number, factor: number): number {
  if (scale <= 0) return 1;
  return clamp(scale * factor, SCALE_MIN, SCALE_MAX) / scale;
}

/**
 * 手の動きを、置いたものの新しい位置・大きさ・回転にする。area は見本の大きさ（px）。
 * 位置は画面の外へ出さない（0〜1000）。rotate を使わないもの（ステッカー）は canRotate を false に
 */
export function applyGesture(p: Placement, g: Gesture, area: { w: number; h: number }, canRotate = true): Placement {
  const w = area.w > 0 ? area.w : 1;
  const h = area.h > 0 ? area.h : 1;
  return {
    x: Math.round(clamp(p.x + (g.dx / w) * STORY_COORD, 0, STORY_COORD)),
    y: Math.round(clamp(p.y + (g.dy / h) * STORY_COORD, 0, STORY_COORD)),
    scale: Math.round(clamp(p.scale * clampFactor(p.scale, g.factor), SCALE_MIN, SCALE_MAX)),
    rotate: canRotate ? Math.round(normalizeAngle(p.rotate + g.turn)) : p.rotate,
  };
}

/** 置いたものの中心（見本の px）。動かしている途中の量も足す */
export function centerOf(p: { x: number; y: number }, area: { w: number; h: number }, dx = 0, dy = 0): { cx: number; cy: number } {
  return { cx: (p.x / STORY_COORD) * area.w + dx, cy: (p.y / STORY_COORD) * area.h + dy };
}

/** ゴミ箱のところ（見本の下の真ん中）。大きさは見本の大きさから決める */
export function trashZone(area: { w: number; h: number }): { cx: number; cy: number; r: number } {
  const r = Math.max(36, Math.min(56, area.w * 0.13));
  return { cx: area.w / 2, cy: area.h - Math.max(48, area.h * 0.08), r };
}

/** 中心（見本の px）がゴミ箱の上にあるか（ゴミ箱のまわりを少し広く取る） */
export function inTrash(cx: number, cy: number, area: { w: number; h: number }): boolean {
  if (area.w <= 0 || area.h <= 0) return false;
  const z = trashZone(area);
  return Math.hypot(cx - z.cx, cy - z.cy) <= z.r * 1.4;
}

/** 押しただけか（ほとんど動かさず、すぐ離した） */
export function isTap(dx: number, dy: number, ms: number): boolean {
  return Math.hypot(dx, dy) < 8 && ms < 350;
}

/** 空いている場所に入る、いちばん大きな縦 16:9 の見本の大きさ（maxW より広くしない） */
export function previewSize(availW: number, availH: number, maxW = 460): { w: number; h: number } {
  if (!(availW > 0) || !(availH > 0)) return { w: 0, h: 0 };
  const w = Math.floor(Math.min(availW, availH * STORY_ASPECT, maxW));
  return { w, h: Math.floor(w / STORY_ASPECT) };
}

/**
 * 新しく置くものの位置：真ん中から、もう置いてあるものの数だけ少しずつ下へずらす（重なって見えなくならないように）。
 * 下の端に近づいたら上へ戻る
 */
export function nextSpot(count: number, startY = 420): { x: number; y: number } {
  const step = 70;
  const y = startY + ((count * step) % 420);
  return { x: STORY_COORD / 2, y: Math.min(STORY_COORD - 80, y) };
}

/** カウントダウンの終わる時刻の選び方（いまから何時間後か） */
export const COUNTDOWN_PRESETS = [1, 6, 24, 72, 168] as const;

/** いまから hours 時間後の時刻（unix 秒、分にそろえる） */
export function endsAtAfter(nowSec: number, hours: number): number {
  return Math.floor((nowSec + hours * 3600) / 60) * 60;
}

/** 動画の長さ（秒）が Kemuri に入るか（60 秒まで。長さがわからないものは入れる） */
export function videoFits(seconds: number | undefined, max = 60): boolean {
  if (seconds === undefined || !Number.isFinite(seconds)) return true;
  return seconds <= max + 0.5;
}
