// フォント名は tailwind.config.js の fontFamily と一致させる。本文は端末の標準フォント（iOS ではヒラギノ）
export const FONT_ROUND = "MPLUSRounded1c_800ExtraBold";
export const FONT_ROUND_BOLD = "MPLUSRounded1c_700Bold";

/** 丸ゴシックの見出しは Dynamic Type で大きくなりすぎないよう上限を設ける */
export const ROUND_MAX_SCALE = 1.3;
/** 本文は iOS の文字サイズ設定に追従させつつ、レイアウトが崩れない範囲に抑える */
export const BODY_MAX_SCALE = 1.8;
