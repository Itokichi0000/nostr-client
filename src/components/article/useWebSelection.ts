// Web 版：記事の本文（id="article-body"）の中で選んだ文。選び終えるとハイライトのボタンを出す。
// ボタンを押すとブラウザが選んだ範囲を外すので、外れてもすぐには消さない（押す前に消えないように）
import { useEffect, useState } from "react";
import { Platform } from "react-native";

const KEEP_MS = 700;
/** 選んだ文の長さの上限 */
const MAX = 2000;

export function useWebSelection(enabled: boolean): { text: string | null; clear: () => void } {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (Platform.OS !== "web" || !enabled || typeof document === "undefined") return;
    let hide: ReturnType<typeof setTimeout> | null = null;
    const onChange = () => {
      const sel = document.getSelection();
      const body = document.getElementById("article-body");
      const picked = sel && !sel.isCollapsed && body && sel.anchorNode && body.contains(sel.anchorNode) ? sel.toString().trim() : "";
      if (picked) {
        if (hide) clearTimeout(hide);
        hide = null;
        setText(picked.slice(0, MAX));
      } else if (!hide) {
        hide = setTimeout(() => {
          hide = null;
          setText(null);
        }, KEEP_MS);
      }
    };
    document.addEventListener("selectionchange", onChange);
    return () => {
      if (hide) clearTimeout(hide);
      document.removeEventListener("selectionchange", onChange);
    };
  }, [enabled]);
  const clear = () => {
    setText(null);
    if (Platform.OS === "web" && typeof document !== "undefined") document.getSelection()?.removeAllRanges();
  };
  return { text: enabled ? text : null, clear };
}
