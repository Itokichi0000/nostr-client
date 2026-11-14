// アプリの口調（設定 → のろしくんと口調）。ふつう・関西弁・武士・ギャル。
// say("ふつうの文") は、表（toneTable.ts）にあればその口調の文を、なければそのままを返す。
// 呼ぶ側を書き換えずに済むよう、知らせ（toast）・空の画面（EmptyState）・読み込み・エラーの画面・ボタン（Button）の中で通している
import { useCallback } from "react";

import { getLang, t } from "@/i18n";

import { usePrefs } from "./prefs";
import { TONE_TABLE, TONE_TEMPLATES } from "./toneTable";

export type AppTone = "normal" | "kansai" | "bushi" | "gyaru";

// 名前は出すところで t(label) する。例の文（sample）は日本語の口調の見本なので、英語では出さない
export const APP_TONES: { id: AppTone; label: string; sample: string }[] = [
  { id: "normal", label: "ふつう", sample: "送りました" }, // i18n-ignore
  { id: "kansai", label: "関西弁", sample: "送ったで！" }, // i18n-ignore
  { id: "bushi", label: "武士", sample: "しかと届けたり" }, // i18n-ignore
  { id: "gyaru", label: "ギャル", sample: "送っといたよ〜✌️" }, // i18n-ignore
];

export const isAppTone = (v: unknown): v is AppTone => APP_TONES.some((t) => t.id === v);

const INDEX: Record<Exclude<AppTone, "normal">, 0 | 1 | 2> = { kansai: 0, bushi: 1, gyaru: 2 };

/** その口調の文。表にない文はそのまま */
export function sayIn(tone: AppTone, text: string): string {
  // 英語のときは口調を使わず、訳を返す（口調は日本語だけ）
  if (getLang() === "en") return t(text);
  if (tone === "normal" || !text) return text;
  const i = INDEX[tone];
  if (i === undefined) return text;
  const hit = Object.hasOwn(TONE_TABLE, text) ? TONE_TABLE[text] : undefined;
  if (hit) return hit[i];
  for (const t of TONE_TEMPLATES) {
    const m = t.re.exec(text);
    if (m) return t.to[i]([...m]);
  }
  return text;
}

/** いまの設定の口調で（描き直さなくてよいところ：知らせなど） */
export function say(text: string): string {
  let tone: AppTone = "normal";
  try {
    tone = usePrefs.getState().appTone;
  } catch {
    // 設定を読めないとき（エラーの画面など）はふつうのまま
  }
  return sayIn(tone, text);
}

/** 画面の部品で使う（口調を変えたら描き直す） */
export function useSay(): (text: string) => string {
  const tone = usePrefs((s) => s.appTone);
  return useCallback((text: string) => sayIn(tone, text), [tone]);
}
