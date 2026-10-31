// のろしくんのひとこと。場面ごと・口調ごとに数種類あって、出すたびにランダムに 1 つ選ぶ
import type { AppTone } from "@/lib/tone";
import type { MascotMood } from "./NoroshiKun";

export type MascotScene = "empty" | "alerts" | "dm" | "search" | "loading";

/** 場面ごとの表情（いくつかからランダム） */
export const SCENE_MOODS: Record<MascotScene, MascotMood[]> = {
  empty: ["normal", "smile"],
  alerts: ["sleepy", "normal"],
  dm: ["flag", "smile"],
  search: ["surprised"],
  loading: ["flag", "normal"],
};

const LINES: Record<AppTone, Record<MascotScene, string[]>> = {
  normal: {
    empty: ["ここはまだ静かだね", "のんびり待とうか", "けむりが上がるのを待ってるよ", "なにも無い日も、たまにはいいね"],
    alerts: ["通知はまだ来てないよ", "静かだね…ふあぁ", "だれかの反応、待ってるね"],
    dm: ["まだだれとも話してないね", "最初のひとこと、送ってみる？", "メッセージ、待ってるよ"],
    search: ["見つからなかったみたい…", "別の言葉で探してみよう", "うーん、どこだろう？"],
    loading: ["けむりを集めてるよ…", "リレーに聞いてるよ…", "のろしを上げてるよ…", "ちょっと待ってね…"],
  },
  kansai: {
    empty: ["ここはまだ静かやなあ", "のんびり待とか", "けむり上がるん待っとるで"],
    alerts: ["通知はまだ来てへんで", "静かやなあ…ふあぁ", "だれか反応してくれへんかな"],
    dm: ["まだだれとも話してへんな", "最初のひとこと、送ってみ？", "メッセージ待っとるで"],
    search: ["見つからへんかったわ…", "ちゃう言葉で探してみよか", "うーん、どこ行ったんやろ"],
    loading: ["けむり集めとるで…", "リレーに聞いとるで…", "ちょっと待っててや…"],
  },
  bushi: {
    empty: ["ここはいまだ静かでござる", "しばし待たれよ", "のろしの上がるを待っておる"],
    alerts: ["知らせはいまだ届かぬ", "静かな夜でござるな…", "誰ぞの返事を待っておる"],
    dm: ["いまだ誰とも語らっておらぬ", "まずは一筆、したためられよ", "文を待っておるでござる"],
    search: ["見つからなんだ…", "別の言葉にて探されよ", "むむ、いずこへ…"],
    loading: ["けむりを集めておる…", "リレーに問うておる…", "しばし待たれよ…"],
  },
  gyaru: {
    empty: ["ここまだ静かじゃん", "のんびり待と〜", "けむり上がるの待ってる〜✨"],
    alerts: ["通知まだ来てないよ〜", "静かすぎてねむ…", "だれか反応してほしい〜🥺"],
    dm: ["まだだれとも話してないじゃん", "最初のひとこと送っちゃお〜💌", "メッセージ待ってる〜"],
    search: ["見つかんなかった〜🥺", "ちがう言葉で探そ〜", "え、どこ〜？"],
    loading: ["けむり集め中〜💨", "リレーに聞いてる〜", "ちょい待ち〜✌️"],
  },
};

/** seed（0 以上 1 未満）で 1 つ選ぶ。出すたびに Math.random() を渡すと、ランダムに変わる */
const pick = <T,>(list: T[], seed: number): T => list[Math.min(list.length - 1, Math.floor(seed * list.length))];

/** 場面のひとことと表情を 1 つ選ぶ（口調を変えても、同じ seed なら同じ番目のひとことにする） */
export function pickMascotLine(scene: MascotScene, tone: AppTone, seed: number): { line: string; mood: MascotMood } {
  const lines = LINES[tone]?.[scene] ?? LINES.normal[scene];
  return { line: pick(lines, seed), mood: pick(SCENE_MOODS[scene], (seed * 7) % 1) };
}

/** 空の画面の見出しから場面を決める（呼ぶ側を書き換えずに、通知・DM・さがすで違うひとことにする） */
export function sceneOfTitle(title: string): MascotScene {
  if (/見つかり|見つから|探せ/.test(title)) return "search";
  if (/通知|足あと/.test(title)) return "alerts";
  if (/メッセージ|DM|会話/.test(title)) return "dm";
  return "empty";
}
