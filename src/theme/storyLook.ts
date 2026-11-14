// 画面の言葉：名前（label・name）と説明（hint・desc）は日本語のまま持ち、出すところで t(item.label) する（英語の訳は src/i18n/en/lib.ts）。
// けむり（ストーリー）の見た目：文字だけのけむりの地の色・文字の大きさ・消えるまでの時間。
// 地の色と文字の大きさは、けむりのタグ（noroshi-bg・noroshi-size）で受け取った人にも伝わる（Noroshi だけの印。ほかのアプリは知らないまま無視する）
export type StoryBg = { id: string; label: string; colors: string[]; ink: string };

/** 文字だけのけむりの地。"accent" はアクセントの色（設定 → 見た目）で描く */
export const STORY_BGS: StoryBg[] = [
  { id: "accent", label: "アクセント", colors: [], ink: "#ffffff" }, // i18n-ignore
  { id: "ember", label: "焚き火", colors: ["#ff9a3d", "#ff5268"], ink: "#ffffff" }, // i18n-ignore
  { id: "dusk", label: "夕暮れ", colors: ["#7b5cff", "#ff7a9a"], ink: "#ffffff" }, // i18n-ignore
  { id: "sky", label: "空", colors: ["#38b6ff", "#7be0c3"], ink: "#ffffff" }, // i18n-ignore
  { id: "leaf", label: "若葉", colors: ["#86b300", "#2fbf8f"], ink: "#ffffff" }, // i18n-ignore
  { id: "sakura", label: "さくら", colors: ["#ffc2d4", "#ff8fb1"], ink: "#5a2238" }, // i18n-ignore
  { id: "night", label: "夜", colors: ["#1b1729", "#3d2f6b"], ink: "#ffffff" }, // i18n-ignore
  { id: "paper", label: "和紙", colors: ["#fff6e8", "#ffe2c4"], ink: "#3a2c1c" }, // i18n-ignore
];

export const DEFAULT_STORY_BG = "accent";

export const storyBg = (id: string | undefined): StoryBg => STORY_BGS.find((b) => b.id === id) ?? STORY_BGS[0];

export type StoryTextSize = "s" | "m" | "l";

/** 文字だけのけむりの文字の大きさ（文字の大きさ・行の高さ） */
export const STORY_TEXT_SIZES: { id: StoryTextSize; label: string; font: number; line: number }[] = [
  { id: "s", label: "小", font: 18, line: 28 }, // i18n-ignore
  { id: "m", label: "中", font: 24, line: 36 }, // i18n-ignore
  { id: "l", label: "大", font: 32, line: 44 }, // i18n-ignore
];

export const isStoryTextSize = (v: unknown): v is StoryTextSize => v === "s" || v === "m" || v === "l";

/** 消えるまでの時間（時間）。24 時間より長くはしない */
export const STORY_HOURS = [6, 12, 24] as const;
