import { Platform } from "react-native";

import type { StoryFontId } from "@/nostr/storyStickers";
import { FONT_MINCHO_BOLD, FONT_MONO, FONT_ROUND } from "./fonts";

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
  // Kemuri 2 で足したグラデーション（3 色。写真のない Kemuri の地）
  { id: "aurora", label: "オーロラ", colors: ["#1fd1c1", "#5b6cff", "#c86bff"], ink: "#ffffff" }, // i18n-ignore
  { id: "sunset", label: "夕焼け", colors: ["#ffcf5c", "#ff7a59", "#d6336c"], ink: "#ffffff" }, // i18n-ignore
  { id: "ocean", label: "海", colors: ["#0b3d91", "#1e88e5", "#64d8ff"], ink: "#ffffff" }, // i18n-ignore
  { id: "candy", label: "キャンディ", colors: ["#ff9ad5", "#b98cff", "#7fd8ff"], ink: "#ffffff" }, // i18n-ignore
  { id: "forest", label: "森", colors: ["#0f3d2e", "#2f7d4f", "#a3d977"], ink: "#ffffff" }, // i18n-ignore
  { id: "mono", label: "モノクロ", colors: ["#111111", "#3a3a3a", "#8a8a8a"], ink: "#ffffff" }, // i18n-ignore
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

// ─── 置いた文字（noroshi-text）の書体と色 ──────────────────────

/**
 * 置いた文字の書体。どれも端末にあるもの・アプリに入っているもの（新しく読み込まない）。id は nostr/storyStickers.ts の STORY_FONT_IDS。
 * hand（手書き風）は、日本語の手書きの書体が端末にないので、英数字だけ手書き風になる（日本語はその端末の書体）
 */
export const STORY_FONTS: { id: StoryFontId; label: string }[] = [
  { id: "rounded", label: "まる" }, // i18n-ignore
  { id: "serif", label: "明朝" }, // i18n-ignore
  { id: "mono", label: "等幅" }, // i18n-ignore
  { id: "hand", label: "手書き" }, // i18n-ignore
];

const FONT_HAND = Platform.select({ ios: "Chalkboard SE", android: "casual", default: "'Klee','Klee One','Chalkboard SE','Comic Sans MS',cursive" });

/** 書体の id から、描くときの fontFamily */
export function storyFontFamily(id: StoryFontId | undefined): string | undefined {
  switch (id) {
    case "serif":
      return FONT_MINCHO_BOLD;
    case "mono":
      return FONT_MONO;
    case "hand":
      return FONT_HAND;
    default:
      return FONT_ROUND;
  }
}

/** 置いた文字の色の並び（Kemuri の中身の色。テーマの色ではない） */
export const STORY_TEXT_COLORS = ["#ffffff", "#111111", "#ff8a3d", "#ff5268", "#ffd23f", "#7be0c3", "#38b6ff", "#b98cff", "#ff9ad5", "#86b300"] as const;

/**
 * 置いた文字の地（noroshi-text の地）。solid：選んだ色で塗った札に、読める色（白か黒）の文字。soft：うすい黒の札に、選んだ色の文字。
 * none：地なしで、選んだ色の文字（写真の上でも読めるよう影を付ける）
 */
export function storyTextPaint(color: string, bg: "none" | "solid" | "soft"): { ink: string; plate: string | null } {
  if (bg === "soft") return { ink: color, plate: "rgba(0,0,0,0.45)" };
  if (bg === "none") return { ink: color, plate: null };
  const n = parseInt(color.slice(1), 16);
  const light = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150;
  return { ink: light ? "#111111" : "#ffffff", plate: color };
}
