// パソコンのブラウザでのキーボード操作。文字を入力しているあいだ（入力欄・本文の編集）は、ふつうの文字として打てるよう反応しない
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { Platform } from "react-native";

export type KeyHandler = (e: KeyboardEvent) => boolean | void;

function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

/**
 * キーが押されたら handler を呼ぶ（Web だけ）。入力欄が Esc などを先に止めてしまわないよう、いちばん先（capture）で受け取る。handler が true を返したら、ブラウザのふだんの動きを止める。
 * whileTyping が false（既定）なら、入力欄で打っているあいだは呼ばない
 */
export function useWebKeys(handler: KeyHandler, { whileTyping = false, enabled = true } = {}) {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    if (Platform.OS !== "web" || !enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || (!whileTyping && typing(e))) return;
      if (ref.current(e) === true) e.preventDefault();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [whileTyping, enabled]);
}

/** その画面が前に出ているあいだだけ受け取る */
export function useScreenWebKeys(handler: KeyHandler, opts: { whileTyping?: boolean } = {}) {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  const whileTyping = !!opts.whileTyping;
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "web") return;
      const onKey = (e: KeyboardEvent) => {
        if (e.isComposing || (!whileTyping && typing(e))) return;
        if (ref.current(e) === true) e.preventDefault();
      };
      document.addEventListener("keydown", onKey, true);
      return () => document.removeEventListener("keydown", onKey, true);
    }, [whileTyping]),
  );
}

/** 修飾キー（Ctrl・⌘・Alt）を押していない、ただの 1 文字か */
export function plainKey(e: KeyboardEvent, key: string): boolean {
  return !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === key;
}
