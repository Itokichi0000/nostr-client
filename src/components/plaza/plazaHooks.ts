// 広場が見えているか（ほかの画面・アプリが裏なら止める）と、送れたリアクション・Zap の演出の順番待ち。
// どちらも Plaza から呼ぶ小さなフック（広場の状態は plazaStore にあり、ここでは持たない）
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { onPlazaFx, type PlazaFx } from "@/lib/plazaFx";
import { playFx, usePlaza } from "./plazaStore";

/** ほかの画面を開いているあいだ・アプリが裏にあるあいだは、歩くのも足踏みも止める（active が false） */
export function usePlazaActive() {
  const [focused, setFocused] = useState(true);
  const [appActive, setAppActive] = useState(AppState.currentState !== "background");
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => setAppActive(st === "active"));
    return () => sub.remove();
  }, []);
  const active = focused && appActive;
  return { focused, active };
}

/**
 * リアクション・Zap が送れたら、その人のまわりに ♥ と ⚡（ほかの画面から戻ったときは、戻ってから出す）。
 * いま見えているか（activeRef）を返す（届いた反応の演出も、これを見て出す）
 */
export function usePlazaFxQueue(active: boolean) {
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  const queued = useRef<PlazaFx[]>([]);
  useEffect(
    () =>
      onPlazaFx((fx) => {
        if (!activeRef.current) {
          queued.current.push(fx);
          return;
        }
        play(fx);
      }),
    [],
  );
  useEffect(() => {
    if (!active || queued.current.length === 0) return;
    const list = queued.current.filter((fx) => Date.now() - fx.at < 15_000);
    queued.current = [];
    // 画面が切り替わり終わってから
    const id = setTimeout(() => list.forEach(play), 350);
    return () => clearTimeout(id);
  }, [active]);
  return activeRef;
}

/** 合図に合わせて、その人のまわりに演出を出す（広場にいない人の分は出さない） */
function play(fx: PlazaFx) {
  if (!usePlaza.getState().bodies[fx.pubkey]) return;
  if (fx.kind === "react") playFx(fx.pubkey, "heart", fx.label);
  else playFx(fx.pubkey, "zap");
}
