import { Platform } from "react-native";

// フォント名は tailwind.config.js の fontFamily と一致させる。本文は端末の標準フォント（iOS ではヒラギノ）
export const FONT_ROUND = "MPLUSRounded1c_800ExtraBold";
export const FONT_ROUND_BOLD = "MPLUSRounded1c_700Bold";

/** 丸ゴシックの見出しは Dynamic Type で大きくなりすぎないよう上限を設ける */
export const ROUND_MAX_SCALE = 1.3;
/** 本文は iOS の文字サイズ設定に追従させつつ、レイアウトが崩れない範囲に抑える */
export const BODY_MAX_SCALE = 1.8;

// 投稿のデザイン（ターミナル・新聞・和紙など）の書体。どれも端末にもとからあるもの（フォントを同梱しない・読み込まない）。
// iPhone・Android は 1 つの名前しか受け付けないので、名前を 1 つだけ渡す。Web は CSS の並び
/** 等幅（ターミナル・Sats-OS・RPG） */
export const FONT_MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace" });
/** 明朝の太字（新聞の見出し・和紙の名前） */
export const FONT_MINCHO_BOLD = Platform.select({
  ios: "HiraMinProN-W6",
  android: "serif",
  default: "'Hiragino Mincho ProN','Yu Mincho',YuMincho,'Noto Serif JP','Noto Serif CJK JP',serif",
});
/** 明朝（新聞・和紙の本文） */
export const FONT_MINCHO = Platform.select({
  ios: "HiraMinProN-W3",
  android: "serif",
  default: "'Hiragino Mincho ProN','Yu Mincho',YuMincho,'Noto Serif JP','Noto Serif CJK JP',serif",
});
