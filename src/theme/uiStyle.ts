// 投稿の見た目を選ぶ（2026-11-19 本人の依頼「ホームや DM などの画面のスタイルを、各ユーザーが細かく変えられるように」）。
// "simple" は飾りなし（区切り線のリスト・アイコンと数だけのボタン。theme/postLook.ts の flat）、"design" はもちもち（mochi）。
// ホームの上・下のメニュー・DM・通知の区切りは、ネオブルータルの着せ替えの飾りを切るためのものだったので、
// その着せ替えを消したときに外した（2026-11-20、10-106 章）

export type UiChoice = "simple" | "design";

export type UiArea = "post" | "actions";

export type UiStyle = Record<UiArea, UiChoice>;

/**
 * 初めの値：投稿はもちもちのカード（build 9）、ボタンは枠のないシンプル（2026-11-19 の案B）。
 * 2026-11-28 本人の依頼「build 9 と最新の中間」で、カードの温かさと、ボタンの読みやすさ（色の丸が 5 つ並ばない）を組み合わせた
 */
export const DEFAULT_UI_STYLE: UiStyle = { post: "design", actions: "simple" };

/** 2026-11-19〜11-27 の初めの値（prefs の版 7 で、このままの人だけもちもちに移す） */
export const LEGACY_SIMPLE_UI_STYLE: UiStyle = { post: "simple", actions: "simple" };

/** 設定の画面に並べる順と名前（英語は src/i18n/en/settings.ts） */
export const UI_AREAS: { id: UiArea; label: string; simple: string; design: string }[] = [
  { id: "post", label: "投稿の並べ方", simple: "区切り線のリスト", design: "カード" }, // i18n-ignore
  { id: "actions", label: "投稿のボタン", simple: "アイコンと数", design: "枠つき" }, // i18n-ignore
];

const isChoice = (v: unknown): v is UiChoice => v === "simple" || v === "design";

/** 保存した値を読み直す（知らない値・足りない項目は初めの値に。前の版の項目（homeTop・tabBar・dm・alerts）は捨てる） */
export function cleanUiStyle(v: unknown): UiStyle {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<UiArea, unknown>>;
  const out = { ...DEFAULT_UI_STYLE };
  for (const k of Object.keys(DEFAULT_UI_STYLE) as UiArea[]) if (isChoice(o[k])) out[k] = o[k] as UiChoice;
  return out;
}
