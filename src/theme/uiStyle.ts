// 画面ごとの見た目（2026-11-19 本人の依頼「ホームや DM などの画面のスタイルを、各ユーザーが細かく変えられるように」）。
// 着せ替え（theme/skins.ts）の飾り（太い線・ずらした影・塗った札）を、画面ごとに使うか選ぶ。
// "simple" は飾りなし（白い地・細い線・区切り線のリスト）、"design" は着せ替えのとおり。
// 画面の側は SkinArea（ThemeProvider.tsx）で包むだけで、中の部品は今までどおり useSkin().pop を見ればよい。
// 投稿の並べ方とボタンは、飾りなしの形（flat）を別に持つ（theme/postLook.ts）

export type UiChoice = "simple" | "design";

export type UiArea = "homeTop" | "tabBar" | "post" | "actions" | "dm" | "alerts";

export type UiStyle = Record<UiArea, UiChoice>;

/** 初めの値：みんな飾りなし（ホームの案B。2026-11-19） */
export const DEFAULT_UI_STYLE: UiStyle = { homeTop: "simple", tabBar: "simple", post: "simple", actions: "simple", dm: "simple", alerts: "simple" };

/** 着せ替えの飾りをすべての画面で使う（前の見た目） */
export const DESIGN_UI_STYLE: UiStyle = { homeTop: "design", tabBar: "design", post: "design", actions: "design", dm: "design", alerts: "design" };

/** 設定の画面に並べる順と名前（英語は src/i18n/en/settings.ts） */
export const UI_AREAS: { id: UiArea; label: string; simple: string; design: string }[] = [
  { id: "post", label: "投稿の並べ方", simple: "区切り線のリスト", design: "カード" }, // i18n-ignore
  { id: "actions", label: "投稿のボタン", simple: "アイコンと数", design: "枠つき" }, // i18n-ignore
  { id: "homeTop", label: "ホームの上", simple: "シンプル", design: "デザインに合わせる" }, // i18n-ignore
  { id: "tabBar", label: "下のメニュー", simple: "シンプル", design: "デザインに合わせる" }, // i18n-ignore
  { id: "dm", label: "DM", simple: "シンプル", design: "デザインに合わせる" }, // i18n-ignore
  { id: "alerts", label: "通知", simple: "シンプル", design: "デザインに合わせる" }, // i18n-ignore
];

const isChoice = (v: unknown): v is UiChoice => v === "simple" || v === "design";

/** 保存した値を読み直す（知らない値・足りない項目は初めの値に） */
export function cleanUiStyle(v: unknown): UiStyle {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<UiArea, unknown>>;
  const out = { ...DEFAULT_UI_STYLE };
  for (const k of Object.keys(DEFAULT_UI_STYLE) as UiArea[]) if (isChoice(o[k])) out[k] = o[k] as UiChoice;
  return out;
}
