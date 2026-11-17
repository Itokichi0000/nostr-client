// 反応と通知の演出（react4）の、届いたときの 1 回きりの演出：リアクションの雨・伝書鳩・Zap の着信音と振動。
// 呼ぶのは通知（nostr/alerts.ts の push）と DM（nostr/dm/store.ts）だけ。どちらも、署名を確かめたあと・アプリを開いたあとに届いたもの
// （開いたときに届く昔の通知では呼ばない）・出さない通知（ミュート・通知を切った会話など）でないもの、を確かめてから呼ぶ。
//
// 決まり：
// - 演出は演出レイヤー（components/fx/fxBus.ts の playFx）に出す。一覧の行には何も置かない
// - リアクションの雨は、まとめて届いたものを 1 回にまとめ、続けて降らせない（RAIN_GAP_MS に 1 回まで）。鳩も同じ（PIGEON_GAP_MS）
// - 「演出オフ」・アプリが裏・視差効果を減らす、では playFx が粒を出さない（Zap の音と震えは返す）
// - このファイルは通知・DM の置き場を import しない（読み込みの輪を作らない。形だけを受け取る）
import { playFx } from "@/components/fx/fxBus";
import { feedback, playSound } from "@/lib/feedback";
import { inQuietHours } from "@/lib/prefs";

import { isPlayOn } from "./flags";
import { addRainGlyph, rainGlyph, rainStrength, ZAP_TIER_FEEL, zapTier } from "./reactMath";

/** 届いた通知のうち、ここで見るところ（nostr/alerts.ts の AlertItem と同じ名前） */
export type LiveAlert = {
  key: string;
  type: string;
  sats?: number;
  reactions?: { label: string; url?: string }[];
};

/** リアクションの雨：届いてからまとめるまでの待ち・続けて降らせない間 */
export const RAIN_WAIT_MS = 1200;
export const RAIN_GAP_MS = 5000;
/** 伝書鳩：続けて飛ばさない間 */
export const PIGEON_GAP_MS = 6000;

let rainGlyphs: string[] = [];
let rainCount = 0;
let rainTimer: ReturnType<typeof setTimeout> | null = null;
let lastRainAt = 0;
let lastPigeonAt = 0;

function flushRain() {
  rainTimer = null;
  const glyphs = rainGlyphs;
  const n = rainCount;
  rainGlyphs = [];
  rainCount = 0;
  if (n === 0 || !isPlayOn("reactionRain")) return;
  lastRainAt = Date.now();
  playFx({ kind: "emojiRain", emoji: glyphs.length > 0 ? glyphs : ["❤️"], strength: rainStrength(n) });
}

/** 自分の投稿にリアクションが届いた：まとめて、少しあとに 1 回だけ降らせる */
function queueRain(item: LiveAlert) {
  if (!isPlayOn("reactionRain")) return;
  // 1 つのリアクションの通知は、届いたリアクション 1 つ（まとめられたものでも、届いたばかりのものが先頭）
  const label = item.reactions?.[0]?.label;
  rainGlyphs = addRainGlyph(rainGlyphs, label === undefined ? "❤️" : rainGlyph(label));
  rainCount += 1;
  if (rainTimer) return;
  // 前に降らせてから間があいていなければ、あいたときに降らせる（そのあいだに届いたものもまとめる）
  const wait = Math.max(RAIN_WAIT_MS, lastRainAt + RAIN_GAP_MS - Date.now());
  rainTimer = setTimeout(flushRain, wait);
}

/** 返信・DM が届いた：画面の端から鳩が飛んでくる（続けては飛ばさない） */
export function sendPigeon(what: "reply" | "dm") {
  if (!isPlayOn("pigeon")) return;
  const now = Date.now();
  if (now - lastPigeonAt < PIGEON_GAP_MS) return;
  lastPigeonAt = now;
  playFx({ kind: "pigeon", strength: 1, emoji: what === "dm" ? ["🕊️", "✉️"] : undefined });
}

/** Zap を受け取った：額の段階で、震え方と音を変える（おやすみ時間は鳴らさない） */
function zapChime(sats: number) {
  if (inQuietHours()) return;
  const tier = zapTier(sats);
  feedback.zap(ZAP_TIER_FEEL[tier]);
  // いちばん大きい段階は、コインの音も重ねる
  if (tier === 3) setTimeout(() => playSound("coin"), 380);
}

/**
 * 届いた通知の演出。音と震えをここで返したなら true（呼んだ側は、いつもの通知の音を鳴らさない）
 */
export function liveAlertFx(item: LiveAlert): boolean {
  if (item.type === "like") queueRain(item);
  else if (item.type === "reply" || item.type === "mention" || item.type === "quote") sendPigeon("reply");
  if (item.type === "zap" && isPlayOn("zapChime")) {
    zapChime(item.sats ?? 0);
    return true;
  }
  return false;
}

/** アカウントを切り替えた・ログアウトした：まとめている途中の雨を捨てる */
export function resetLiveFx() {
  if (rainTimer) clearTimeout(rainTimer);
  rainTimer = null;
  rainGlyphs = [];
  rainCount = 0;
}
