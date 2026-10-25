// Mac 版のレトロ表示（昔の Windows 風）の色と立体の縁。縁は box-shadow の内側の線で描く（98.css と同じ作り方）
import { isDesktop } from "@/lib/desktop";
import { usePrefs, type RetroTitle } from "@/lib/prefs";

export const FACE = "#c0c0c0";
export const FACE_LIGHT = "#dfdfdf";
export const SHADOW = "#808080";
export const DARK = "#0a0a0a";
export const FIELD = "#ffffff";
export const INK = "#000000";
/** 補足の文字（白・灰色の地の上で 4.5:1 以上） */
export const INK_SUB = "#4a4458";
/** ヘルプの吹き出しの地 */
export const TOOLTIP = "#ffffe1";
/** 自分が押したスタンプなど、選んでいるものの淡い地 */
export const PICKED = "#ffe2cc";

/** 出っ張った縁（ボタン・窓） */
export const RAISED = `inset -1px -1px ${DARK}, inset 1px 1px #ffffff, inset -2px -2px ${SHADOW}, inset 2px 2px ${FACE_LIGHT}`;
/** へこんだ縁（押したボタン） */
export const PRESSED = `inset -1px -1px #ffffff, inset 1px 1px ${DARK}, inset -2px -2px ${FACE_LIGHT}, inset 2px 2px ${SHADOW}`;
/** 窪み（入力欄・画像の枠） */
export const SUNKEN = `inset 1px 1px ${SHADOW}, inset -1px -1px #ffffff, inset 2px 2px ${DARK}, inset -2px -2px ${FACE_LIGHT}`;
/** 下の欄の小さな窪み */
export const STATUS = `inset 1px 1px ${SHADOW}, inset -1px -1px #ffffff`;
/** 窓の落とす影 */
export const DROP = "5px 5px 0 rgba(0, 0, 0, 0.28)";

const BARS: Record<RetroTitle, string> = {
  noroshi: "linear-gradient(90deg, #8a3409, #e8601c)",
  classic: "linear-gradient(90deg, #000080, #1084d0)",
};
const IDLE_BAR = "linear-gradient(90deg, #808080, #b5b5b5)";

/** タイトルバーの地（選んでいる窓だけ色、ほかは灰色） */
export function titleBar(style: RetroTitle, active: boolean): string {
  return active ? BARS[style] : IDLE_BAR;
}

/** レトロ表示か（Mac 版で、設定がオンのとき） */
export function useRetro(): boolean {
  const on = usePrefs((s) => s.retro);
  return on && isDesktop();
}

export function isRetro(): boolean {
  return usePrefs.getState().retro && isDesktop();
}

/** デスクトップの色が明るいか（上に載せる文字の色を決める） */
export function lightDesk(color: string): boolean {
  const m = color.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return false;
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6;
}
