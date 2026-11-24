// のろしくんのひとこと。場面ごと・口調ごとに数種類あって、出すたびにランダムに 1 つ選ぶ
import { getLang, t } from "@/i18n";
import type { AppTone } from "@/lib/tone";
import type { MascotMood } from "./NoroshiKun";

/** start は、まだだれもフォローしていない人のホーム（待っても何も来ないので、「待とう」とは言わない） */
export type MascotScene = "empty" | "start" | "alerts" | "dm" | "search" | "loading";

/** 場面ごとの表情（いくつかからランダム） */
export const SCENE_MOODS: Record<MascotScene, MascotMood[]> = {
  empty: ["normal", "smile"],
  start: ["flag", "smile"],
  alerts: ["sleepy", "normal"],
  dm: ["flag", "smile"],
  search: ["surprised"],
  loading: ["flag", "normal"],
};

// ひとことは日本語のまま持ち、選ぶときに t() する。英語のときは口調を使わず、ふつうのひとことの訳（辞書 en/lib.ts）
const LINES: Record<AppTone, Record<MascotScene, string[]>> = {
  normal: {
    empty: ["ここはまだ静かだね", "のんびり待とうか", "けむりが上がるのを待ってるよ", "なにも無い日も、たまにはいいね"], // i18n-ignore
    start: ["気になる人、いるかな？", "だれかを探しにいこう", "まずはのぞいてみよう"], // i18n-ignore
    alerts: ["投稿すると、反応が届くよ", "静かだね…ふあぁ", "だれかの反応、待ってるね"], // i18n-ignore
    dm: ["最初のひとこと、送ってみる？", "メッセージ、待ってるよ", "だれかに話しかけてみる？"], // i18n-ignore
    search: ["見つからなかったみたい…", "別の言葉で探してみよう", "うーん、どこだろう？"], // i18n-ignore
    loading: ["けむりを集めてるよ…", "リレーに聞いてるよ…", "投稿を読み込んでるよ…", "ちょっと待ってね…"], // i18n-ignore
  },
  kansai: {
    empty: ["ここはまだ静かやなあ", "のんびり待とか", "けむり上がるん待っとるで"], // i18n-ignore
    start: ["気になる人、おるかな？", "だれか探しにいこか", "まずはのぞいてみよか"], // i18n-ignore
    alerts: ["投稿したら、反応が届くで", "静かやなあ…ふあぁ", "だれか反応してくれへんかな"], // i18n-ignore
    dm: ["最初のひとこと、送ってみ？", "メッセージ待っとるで", "だれかに話しかけてみ？"], // i18n-ignore
    search: ["見つからへんかったわ…", "ちゃう言葉で探してみよか", "うーん、どこ行ったんやろ"], // i18n-ignore
    loading: ["けむり集めとるで…", "リレーに聞いとるで…", "ちょっと待っててや…"], // i18n-ignore
  },
  bushi: {
    empty: ["ここはいまだ静かでござる", "しばし待たれよ", "のろしの上がるを待っておる"], // i18n-ignore
    start: ["気になる御仁はおられるか", "誰ぞを探しに参ろう", "まずはのぞいてみられよ"], // i18n-ignore
    alerts: ["のろしを上げれば、返事が届くでござる", "静かな夜でござるな…", "誰ぞの返事を待っておる"], // i18n-ignore
    dm: ["まずは一筆、したためられよ", "文を待っておるでござる", "誰ぞに声をかけてみられよ"], // i18n-ignore
    search: ["見つからなんだ…", "別の言葉にて探されよ", "むむ、いずこへ…"], // i18n-ignore
    loading: ["けむりを集めておる…", "リレーに問うておる…", "しばし待たれよ…"], // i18n-ignore
  },
  gyaru: {
    empty: ["ここまだ静かじゃん", "のんびり待と〜", "けむり上がるの待ってる〜✨"], // i18n-ignore
    start: ["気になる人いるかな〜？", "だれか探しにいこ〜✨", "まずのぞいてみよ〜"], // i18n-ignore
    alerts: ["投稿したら反応くるよ〜✨", "静かすぎてねむ…", "だれか反応してほしい〜🥺"], // i18n-ignore
    dm: ["最初のひとこと送っちゃお〜💌", "メッセージ待ってる〜", "だれかに話しかけちゃお〜"], // i18n-ignore
    search: ["見つかんなかった〜🥺", "ちがう言葉で探そ〜", "え、どこ〜？"], // i18n-ignore
    loading: ["けむり集め中〜💨", "リレーに聞いてる〜", "ちょい待ち〜✌️"], // i18n-ignore
  },
};

/** seed（0 以上 1 未満）で 1 つ選ぶ。出すたびに Math.random() を渡すと、ランダムに変わる */
const pick = <T,>(list: T[], seed: number): T => list[Math.min(list.length - 1, Math.floor(seed * list.length))];

/** 場面のひとことと表情を 1 つ選ぶ（口調を変えても、同じ seed なら同じ番目のひとことにする） */
export function pickMascotLine(scene: MascotScene, tone: AppTone, seed: number): { line: string; mood: MascotMood } {
  const lines = (getLang() === "en" ? undefined : LINES[tone]?.[scene]) ?? LINES.normal[scene];
  return { line: t(pick(lines, seed)), mood: pick(SCENE_MOODS[scene], (seed * 7) % 1) };
}

/** 空の画面の見出しから場面を決める（呼ぶ側を書き換えずに、通知・DM・さがすで違うひとことにする） */
export function sceneOfTitle(title: string): MascotScene {
  // 英語の見出し（呼ぶ側で t() したもの）でも分ける
  if (/見つかり|見つから|探せ|not found|no results|couldn.t find|no matches/i.test(title)) return "search";
  // まだだれもフォローしていない人のホーム：「待とう」ではなく、探しにいくひとことを
  if (/誰もフォローしていません|not following anyone/i.test(title)) return "start";
  if (/通知|足あと|notification|footprint/i.test(title)) return "alerts";
  if (/メッセージ|DM|会話|message|conversation/i.test(title)) return "dm";
  return "empty";
}
