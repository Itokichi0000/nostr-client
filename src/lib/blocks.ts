// ビットコインの最新のブロック高（mempool.space の公開 API）。ホームの空が見えているあいだだけ 1 分ごとに見に行き、
// 高さが上がったら流れ星を順番待ちに入れる。最初に読んだ高さは目安にするだけで、流れ星は出さない
import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { AppState } from "react-native";
import { create } from "zustand";

import { usePrefs } from "./prefs";
import { enqueueSkyShow } from "./skyShows";

const TIP_URL = "https://mempool.space/api/blocks/tip/height";
const INTERVAL_MS = 60_000;

/** いちばん新しいブロックの高さ（まだ読めていなければ null） */
export const useBlockTip = create<{ height: number | null }>()(() => ({ height: null }));

async function poll() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(TIP_URL, { signal: controller.signal });
    if (!res.ok) return;
    const height = Number((await res.text()).trim());
    if (!Number.isSafeInteger(height) || height <= 0) return;
    const prev = useBlockTip.getState().height;
    if (prev !== null && height > prev) enqueueSkyShow({ id: `block:${height}`, kind: "meteor", height });
    if (prev === null || height > prev) useBlockTip.setState({ height });
  } catch {
    // つながらないときは次の回にまた見る
  } finally {
    clearTimeout(timer);
  }
}

/** 画面が見えていて、アプリが前にあり、設定がオンのあいだだけ見張る */
export function useBlockWatcher() {
  const enabled = usePrefs((s) => s.blockMeteors);
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      let timer: ReturnType<typeof setInterval> | null = null;
      const start = () => {
        if (timer) return;
        poll();
        timer = setInterval(poll, INTERVAL_MS);
      };
      const stop = () => {
        if (timer) clearInterval(timer);
        timer = null;
      };
      if (AppState.currentState === "active") start();
      const sub = AppState.addEventListener("change", (state) => (state === "active" ? start() : stop()));
      return () => {
        stop();
        sub.remove();
      };
    }, [enabled]),
  );
}
