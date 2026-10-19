// フォント名は tailwind.config.js の fontFamily と一致させる
export const FONT_PIXEL = "Jacquard12_400Regular";
export const FONT_DOT = "DotGothic16_400Regular";

/** Jacquard 12 の飾り見出しは Dynamic Type で大きくなりすぎないよう上限を設ける */
export const PIXEL_MAX_SCALE = 1.15;
/** 本文（DotGothic16）は iOS の文字サイズ設定に追従させつつ、レイアウトが崩れない範囲に抑える */
export const DOT_MAX_SCALE = 1.6;
