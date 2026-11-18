// 触った手ごたえ：触覚（expo-haptics）と効果音（expo-audio）。
// 画面からは「何が起きたか」（feedback.pop・thud など）だけを呼び、どう震わせるかはここで決める。
// 触覚の強さは設定（prefs.haptics：オフ・ひかえめ・ふつう・しっかり）。ふだんの効果音は、送った・Zap・通知の 3 つだけ（設定でオフにできる）。
// コイン・煙・火・紙吹雪の音は、演出レイヤー（components/fx/fxBus.ts の playFx）が呼んだときだけ鳴る（同じ設定に従う）
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import { AccessibilityInfo, Platform } from "react-native";

import { setLongPressFeel } from "./pressableStyleFix";
import { inQuietHours, usePrefs, type HapticLevel } from "./prefs";

const SOURCES = {
  send: require("../../assets/sounds/send.wav"),
  zap: require("../../assets/sounds/zap.wav"),
  alert: require("../../assets/sounds/alert.wav"),
  // 演出レイヤーの音（scripts/make-sounds.mjs が作る合成音）
  coin: require("../../assets/sounds/coin.wav"),
  puff: require("../../assets/sounds/puff.wav"),
  crackle: require("../../assets/sounds/crackle.wav"),
  pop: require("../../assets/sounds/pop.wav"),
  // タイプライター音（遊び機能 typeSound。components/compose/play/typeSound.ts）
  key: require("../../assets/sounds/key.wav"),
  ding: require("../../assets/sounds/ding.wav"),
  // 起動音（遊び機能 bootSound。components/scene2/BootSound.tsx）
  bootChime: require("../../assets/sounds/bootChime.wav"),
  bootSmoke: require("../../assets/sounds/bootSmoke.wav"),
  bootBell: require("../../assets/sounds/bootBell.wav"),
} as const;

export type Sound = keyof typeof SOURCES;

const players = new Map<Sound, AudioPlayer>();
let audioReady = false;

function player(sound: Sound): AudioPlayer {
  let p = players.get(sound);
  if (!p) {
    p = createAudioPlayer(SOURCES[sound]);
    p.volume = 0.5;
    players.set(sound, p);
  }
  return p;
}

/** 効果音を鳴らす（設定がオフなら何もしない）。マナーモードでは鳴らさない */
export function playSound(sound: Sound) {
  if (!usePrefs.getState().sound) return;
  // 自動の確認（npm run e2e）が、どの音を鳴らしたかを見るための記録（確認が置いた配列があるときだけ）
  const log = (globalThis as { __noroshiSound?: unknown }).__noroshiSound;
  if (Array.isArray(log)) log.push(sound);
  try {
    if (!audioReady) {
      audioReady = true;
      setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers" }).catch(() => {});
    }
    const p = player(sound);
    p.seekTo(0).catch(() => {});
    p.play();
  } catch {
    // 音が出せなくても操作は続ける
  }
}

/** 手ごたえの種類 */
type Feel =
  /** 選ぶ・切り替える（タブ・札・スイッチ） */
  | "tick"
  /** 押した（送るボタンなど、結果があとで来るもの） */
  | "press"
  /** 付けた（いいね・スタンプ・リポスト・フォロー・ブックマーク） */
  | "pop"
  /** 外した（付けたものの取り消し） */
  | "unpop"
  /** 長押しが決まった・持ち上げた */
  | "thud"
  /** 境目を越えた（引っぱって更新・はらって閉じる・次の人へ） */
  | "snap"
  /** 届いた・済んだ */
  | "success"
  /** できなかった */
  | "error";

/** 同じ瞬間（OVERLAP_MS 以内）に重なったときは、強いほうだけにする（長押しでメニューを開く → 長押しとメニューの 2 つ） */
const RANK: Record<Feel, number> = { tick: 1, unpop: 1, press: 2, pop: 3, snap: 3, thud: 4, success: 5, error: 5 };
const OVERLAP_MS = 90;
let last = { at: 0, rank: 0 };

const I = Haptics.ImpactFeedbackStyle;
const N = Haptics.NotificationFeedbackType;
const A = Haptics.AndroidHaptics;

type Level = Exclude<HapticLevel, "off">;
type Buzz = { impact: Haptics.ImpactFeedbackStyle } | { notify: Haptics.NotificationFeedbackType } | { select: true } | null;

/** iPhone の震え（強さごと。null は震わせない）。Android の「しっかり」もこれ（振動のモーターで鳴らす） */
const IOS: Record<Feel, Record<Level, Buzz>> = {
  tick: { gentle: null, normal: { select: true }, strong: { impact: I.Light } },
  press: { gentle: null, normal: { impact: I.Soft }, strong: { impact: I.Light } },
  pop: { gentle: { impact: I.Soft }, normal: { impact: I.Light }, strong: { impact: I.Medium } },
  unpop: { gentle: null, normal: { select: true }, strong: { impact: I.Soft } },
  thud: { gentle: { impact: I.Light }, normal: { impact: I.Medium }, strong: { impact: I.Heavy } },
  snap: { gentle: { impact: I.Soft }, normal: { impact: I.Rigid }, strong: { impact: I.Heavy } },
  success: { gentle: { impact: I.Light }, normal: { notify: N.Success }, strong: { notify: N.Success } },
  error: { gentle: { notify: N.Warning }, normal: { notify: N.Error }, strong: { notify: N.Error } },
};

/**
 * Android の「ひかえめ」「ふつう」は、画面の触覚（View.performHapticFeedback）を使う。振動のモーターより短く締まった手ごたえで、
 * 端末の「タップ時の振動」の設定にも従う。新しい種類（Android 11・14 から）がない端末では、後ろのものに替える
 */
const ANDROID: Record<Feel, Haptics.AndroidHaptics[]> = {
  tick: [A.Segment_Tick, A.Clock_Tick],
  press: [A.Virtual_Key],
  pop: [A.Toggle_On, A.Context_Click],
  unpop: [A.Toggle_Off, A.Clock_Tick],
  thud: [A.Long_Press],
  snap: [A.Gesture_End, A.Context_Click],
  success: [A.Confirm, A.Virtual_Key],
  error: [A.Reject, A.Long_Press],
};

const level = (): HapticLevel => usePrefs.getState().haptics;

function buzz(b: Buzz) {
  if (!b) return;
  const run = "impact" in b ? Haptics.impactAsync(b.impact) : "notify" in b ? Haptics.notificationAsync(b.notify) : Haptics.selectionAsync();
  run.catch(() => {});
}

function androidFeel(types: Haptics.AndroidHaptics[], i = 0) {
  if (i >= types.length) return;
  Haptics.performAndroidHapticsAsync(types[i]).catch(() => androidFeel(types, i + 1));
}

/**
 * 自動の確認（npm run e2e）が、どの手ごたえを返したかを見るための記録。Web 版には触覚がないので、確認が置いた配列
 * （window.__noroshiFeel）があるときだけ、震わせる代わりに名前を足す
 */
function record(name: string) {
  const log = (globalThis as { __noroshiFeel?: unknown }).__noroshiFeel;
  if (Array.isArray(log)) log.push(name);
}

/** 震わせる（Web・Mac は触覚がないので、自動の確認のための記録だけ） */
function feel(kind: Feel) {
  const lv = level();
  if (lv === "off") return;
  const now = Date.now();
  if (now - last.at < OVERLAP_MS && last.rank >= RANK[kind]) return;
  const b = IOS[kind][lv];
  if (!b) return;
  last = { at: now, rank: RANK[kind] };
  if (Platform.OS === "web") return record(kind);
  if (Platform.OS === "android" && lv !== "strong") androidFeel(ANDROID[kind]);
  else buzz(b);
}

/** Zap の「ビリビリッ」の続き（いま震えているもの）。次の Zap が来たら前のものは止める */
let zapTimers: ReturnType<typeof setTimeout>[] = [];

/**
 * Zap のビリビリ：短い震えを、だんだん強く・だんだん速く続けて、最後に「届いた」。金額が大きいほど長い
 * （21 sats で 3 回、100 で 5 回、1,000 で 7 回、1 万で 9 回。ひかえめは半分ほど）
 */
function zapBuzz(sats: number) {
  const lv = level();
  if (lv === "off") return;
  for (const t of zapTimers) clearTimeout(t);
  zapTimers = [];
  const full = sats >= 10000 ? 9 : sats >= 1000 ? 7 : sats >= 100 ? 5 : 3;
  const steps = lv === "gentle" ? Math.ceil(full / 2) : full;
  if (Platform.OS === "web") return record(`zap:${steps}`);
  const ramp: Haptics.ImpactFeedbackStyle[] =
    lv === "gentle" ? [I.Soft, I.Soft, I.Light, I.Light, I.Light] : lv === "strong" ? [I.Light, I.Medium, I.Medium, I.Rigid, I.Heavy] : [I.Soft, I.Light, I.Light, I.Medium, I.Rigid];
  const androidRamp = [A.Clock_Tick, A.Clock_Tick, A.Virtual_Key, A.Virtual_Key, A.Long_Press];
  let at = 0;
  for (let i = 0; i < steps; i++) {
    // 前は 70ms あけ、終わりに近づくほど詰める（40ms まで）
    const gap = Math.round(70 - (30 * i) / Math.max(1, steps - 1));
    const r = Math.min(ramp.length - 1, Math.floor((i / Math.max(1, steps - 1)) * (ramp.length - 1)));
    zapTimers.push(
      setTimeout(() => {
        if (Platform.OS === "android" && lv !== "strong") androidFeel([androidRamp[r], A.Virtual_Key]);
        else buzz({ impact: ramp[r] });
      }, at),
    );
    at += gap;
  }
  // 最後の「届いた」は少し間をあけて
  zapTimers.push(
    setTimeout(() => {
      last = { at: Date.now(), rank: 0 };
      feel("success");
    }, at + 90),
  );
  // 続けて震えているあいだは、ほかの軽い手ごたえを重ねない
  last = { at: Date.now() + at, rank: RANK.success };
}

export const feedback = {
  /** 選ぶ・切り替える（タブ・札・スイッチ・金額）。音は鳴らさない */
  tap() {
    feel("tick");
  },
  /** 押した（結果があとで来るもの：Zap を送る・のろしを上げる） */
  press() {
    feel("press");
  },
  /** 付けた（on）・外した（on = false）。いいね・スタンプ・リポスト・フォロー・ブックマークを押した瞬間に */
  pop(on = true) {
    feel(on ? "pop" : "unpop");
  },
  /** 長押しが決まった・持ち上げた（長押しは Pressable が自分で呼ぶ。pressableStyleFix.native.ts） */
  thud() {
    feel("thud");
  },
  /** 境目を越えた（はらって閉じる・次の人へ移る・並べ替えで置いた） */
  snap() {
    feel("snap");
  },
  /**
   * 引っぱって更新が始まった。iPhone は、引っぱって更新の部品（UIRefreshControl）が自分で震えるので重ねない。
   * Android の部品は震えないので、ここで「コトッ」
   */
  refresh() {
    if (Platform.OS !== "ios") feel("snap");
  },
  /** 送った（投稿・DM を押した瞬間）：軽い手ごたえと、送った音 */
  send() {
    feel("press");
    playSound("send");
  },
  /** 届いた・済んだ（音は鳴らさない。送った音は send） */
  sent() {
    feel("success");
  },
  /** Zap を送れた：ビリビリッと、Zap の音 */
  zap(sats = 21) {
    zapBuzz(sats);
    playSound("zap");
  },
  /** 新しい通知が届いた（おやすみ時間は鳴らさない・震わせない） */
  alert() {
    if (inQuietHours()) return;
    feel("thud");
    playSound("alert");
  },
  /** できなかった（音は鳴らさない） */
  error() {
    feel("error");
  },
  /** 設定で強さを選んだとき、その強さで試しに震わせる */
  preview() {
    last = { at: 0, rank: 0 };
    feel("pop");
  },
};

// 長押しが決まった瞬間に震わせる（iPhone・Android のすべての Pressable。Web は何もしない）
setLongPressFeel(() => feedback.thud());

/** スクリーンリーダー向けに結果を読み上げる */
export function announce(message: string) {
  AccessibilityInfo.announceForAccessibility(message);
}
