import { useEffect, useState } from "react";

// 【要確認：取得元】仮に mempool.space の API から取る
const TIP_HEIGHT_URL = "https://mempool.space/api/blocks/tip/height";
const INTERVAL_MS = 60_000;

/** 最新のブロック高。取れないあいだは undefined */
export function useBlockHeight(): number | undefined {
  const [height, setHeight] = useState<number>();

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(TIP_HEIGHT_URL);
        if (!res.ok) return;
        const n = Number(await res.text());
        if (alive && Number.isFinite(n)) setHeight(n);
      } catch {
        // オフライン時などは前の値のまま
      }
    };
    load();
    const id = setInterval(load, INTERVAL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  return height;
}
