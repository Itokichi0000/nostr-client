// 触覚フィードバック（expo-haptics）と効果音（expo-audio）。効果音は設定でオフにできる
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import { AccessibilityInfo, Platform } from "react-native";

import { isNightNow } from "./night";
import { usePrefs } from "./prefs";

const SOURCES = {
  click: require("../../assets/sounds/click.wav"),
  beep: require("../../assets/sounds/beep.wav"),
  send: require("../../assets/sounds/send.wav"),
  zap: require("../../assets/sounds/zap.wav"),
  alert: require("../../assets/sounds/alert.wav"),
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
  // 夜の焚き火モードのあいだは鳴らさない
  if (!usePrefs.getState().sound || isNightNow()) return;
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

function haptic(fn: () => Promise<void>) {
  if (Platform.OS === "web") return;
  // 夜の焚き火モードのあいだは、どの手ごたえもいちばん軽いものにする
  if (isNightNow()) {
    Haptics.selectionAsync().catch(() => {});
    return;
  }
  fn().catch(() => {});
}

export const feedback = {
  /** 送信の成功（投稿・リアクション・DM） */
  sent() {
    haptic(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
    playSound("send");
  },
  /** Zap を送った */
  zap() {
    haptic(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
    playSound("zap");
  },
  /** 新しい通知が届いた */
  alert() {
    haptic(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
    playSound("alert");
  },
  /** 失敗 */
  error() {
    haptic(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
    playSound("beep");
  },
  /** 音を鳴らさない、ごく軽い手ごたえ（スワイプが決まる位置をこえたときなど） */
  tick() {
    haptic(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
  },
  /** 軽い操作（タブ切り替えなど） */
  tap() {
    haptic(() => Haptics.selectionAsync());
    playSound("click");
  },
};

/** スクリーンリーダー向けに結果を読み上げる */
export function announce(message: string) {
  AccessibilityInfo.announceForAccessibility(message);
}
