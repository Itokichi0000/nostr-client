// 演出レイヤーの呼び出し口。どの画面からでも playFx({ kind: "confetti" }) で、画面いっぱいの粒（煙・火・紙吹雪・絵文字の雨・コイン）と、
// いっしょに鳴らす音・手ごたえを出せる。描くのは FxLayer（いちばん上の画面に 1 つだけ置いてある）、粒の動きは particles.ts。
//
// 決まり：
// - 粒を出さないとき：設定の「演出を出す」がオフ（lib/play/flags.ts の fxOff）・アプリが裏にある・
//   端末の「視差効果を減らす」がオン（これは FxLayer が見る）
// - 音は設定の「効果音」（prefs.sound）、手ごたえは触覚の強さ（prefs.haptics）に従う。粒を出さないときも、音と手ごたえは返す
//   （「演出オフ」は見た目だけを止める。アプリが裏にあるときは、どれも出さない）
// - 同時に動かすのは MAX_RUNS まで。それより多く頼まれたら順番待ち（MAX_QUEUE まで。あふれたら古いものから捨てる）
// - 同じ id の演出は 1 回だけ（同じ通知が 2 回届いても、2 回降らせない）
// - 一覧の行の中に粒を置かない（行から呼ぶときも、粒はこの層に出る）。ずっと動き続ける演出は作らない（1 回 3.6 秒まで）
// - 本当に起きたことにだけ使う（払えた・届いた、のあと。押した瞬間に「済んだ」の演出を出さない）
import { AppState } from "react-native";
import { create } from "zustand";

import { feedback, playSound, type Sound } from "@/lib/feedback";
import { isFxOff } from "@/lib/play/flags";
import type { FxKind, FxStrength } from "./particles";

export type FxRequest = {
  kind: FxKind;
  /** 同じ id は 1 回だけ出す（省くと毎回出す） */
  id?: string;
  /** もとの場所（画面の左上から。煙・火・コインが出るところ。省くと下の真ん中） */
  at?: { x: number; y: number };
  strength?: FxStrength;
  /** 絵文字の雨で降らせる絵文字 */
  emoji?: string[];
  /** いっしょに鳴らす音（設定の「効果音」に従う） */
  sound?: Sound;
  /** いっしょに返す手ごたえ（触覚の強さに従う） */
  feel?: "pop" | "sent" | "thud";
};

export type FxRun = { runId: string; seed: number; kind: FxKind; at?: { x: number; y: number }; strength?: FxStrength; emoji?: string[] };

/** 同時に動かす演出の数 */
export const MAX_RUNS = 2;
/** 順番待ちの数 */
export const MAX_QUEUE = 4;
const MAX_REMEMBERED = 300;

export const useFx = create<{ runs: FxRun[]; queue: FxRun[] }>()(() => ({ runs: [], queue: [] }));

const played = new Set<string>();
let counter = 0;

/** 自動の確認（npm run e2e）が、どの演出を出したかを見るための記録（確認が置いた配列があるときだけ） */
function record(kind: string) {
  const log = (globalThis as { __noroshiFx?: unknown }).__noroshiFx;
  if (Array.isArray(log)) log.push(kind);
}

/** 演出を出す。粒を出した（順番待ちに入れた）なら true */
export function playFx(req: FxRequest): boolean {
  if (AppState.currentState !== "active") return false;
  if (req.id) {
    if (played.has(req.id)) return false;
    played.add(req.id);
    if (played.size > MAX_REMEMBERED) played.delete(played.values().next().value as string);
  }
  if (req.sound) playSound(req.sound);
  if (req.feel === "pop") feedback.pop();
  else if (req.feel === "sent") feedback.sent();
  else if (req.feel === "thud") feedback.thud();
  if (isFxOff()) return false;
  counter++;
  const run: FxRun = { runId: `fx${counter}`, seed: (Date.now() ^ Math.imul(counter, 0x9e3779b1)) >>> 0, kind: req.kind, at: req.at, strength: req.strength, emoji: req.emoji };
  record(req.kind);
  useFx.setState((s) => (s.runs.length < MAX_RUNS ? { runs: [...s.runs, run] } : { queue: [...s.queue, run].slice(-MAX_QUEUE) }));
  return true;
}

/** 1 つの演出が終わった（FxLayer が呼ぶ）。順番待ちがあれば次を始める */
export function endFx(runId: string) {
  useFx.setState((s) => {
    if (!s.runs.some((r) => r.runId === runId)) return s;
    const runs = s.runs.filter((r) => r.runId !== runId);
    const [next, ...queue] = s.queue;
    return next ? { runs: [...runs, next], queue } : { runs, queue: s.queue };
  });
}

/** 動いている演出・順番待ちを全部やめる（アプリが裏に回った・演出オフにした・視差効果を減らす） */
export function clearFx() {
  const s = useFx.getState();
  if (s.runs.length > 0 || s.queue.length > 0) useFx.setState({ runs: [], queue: [] });
}
