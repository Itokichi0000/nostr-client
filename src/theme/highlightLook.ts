// i18n-ignore-file（label は出すところで t() を通す）
// Kemuri のハイライト（プロフィールの丸い表紙）の色。まとまりごとに ["noroshi-color", <id>] で選ぶ（storyHighlightTags.ts）。
// 色を直に書いてよいのはこのファイルだけ（ハイライトの色は、着せ替え・アクセントの色によらず同じに見せる）。
// 画面・ほかの部品を import しない（tests/unit/storyHighlights.test.ts から読む）。
// id を消す・変えると、もう上がっているまとまりは決まった色（d から決める）に戻る。足すのはよい

export type HighlightColor = {
  id: string;
  /** 読み上げ・選ぶ札の名前（画面では t() を通す。英語は src/i18n/en/kemuriHighlights.ts） */
  label: string;
  /** グラデーション（左下 → 右上） */
  colors: readonly string[];
};

export const HIGHLIGHT_COLORS: readonly HighlightColor[] = [
  { id: "sunset", label: "夕焼け", colors: ["#ffb03a", "#ff4f6d"] },
  { id: "sakura", label: "さくら", colors: ["#ffb3d1", "#ff4fa0"] },
  { id: "lemon", label: "レモン", colors: ["#ffe14d", "#ff9f1c"] },
  { id: "fire", label: "ほのお", colors: ["#ffcf3d", "#e8361f"] },
  { id: "mint", label: "ミント", colors: ["#7cf5c8", "#14b39a"] },
  { id: "forest", label: "森", colors: ["#c3ef5a", "#2fb36a"] },
  { id: "sky", label: "空", colors: ["#6fe0ff", "#3d6bff"] },
  { id: "ocean", label: "海", colors: ["#3ee0d3", "#2a4fdb"] },
  { id: "grape", label: "ぶどう", colors: ["#d38bff", "#6a3dff"] },
  { id: "candy", label: "キャンディ", colors: ["#ff7ad9", "#ffd36b", "#6be3ff"] },
  { id: "aurora", label: "オーロラ", colors: ["#7affc8", "#5ad1ff", "#c27bff"] },
  { id: "night", label: "夜空", colors: ["#7b6cff", "#2b1f6b"] },
];

export const HIGHLIGHT_COLOR_IDS: readonly string[] = HIGHLIGHT_COLORS.map((c) => c.id);

/** id の色（知らない id は先頭の色） */
export function highlightColor(id: string): HighlightColor {
  return HIGHLIGHT_COLORS.find((c) => c.id === id) ?? HIGHLIGHT_COLORS[0];
}
