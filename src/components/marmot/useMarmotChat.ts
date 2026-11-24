// Marmot のグループの会話を、画面に出す形で持つ。
// 読めたひとことは marmot-ts の履歴（端末の中）から読み、増えた・取り消された分だけを足し引きする
// （履歴の読み直しは、保存してある全部を読むので、届くたびには行わない）
import { useCallback, useEffect, useRef, useState } from "react";

import { loadMarmotHistory, watchMarmotHistory, type MarmotRumor } from "@/nostr/marmot/engine";
import { setViewingMarmot, useMarmot } from "@/nostr/marmot/state";

export type ChatLine = MarmotRumor;

const byTime = (a: ChatLine, b: ChatLine) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1);

/** focused：この画面が見えているか（裏に残っているだけの画面が、届いたひとことを「読んだ」ことにしないように） */
export function useMarmotChat(groupId: string, focused: boolean) {
  const ready = useMarmot((s) => s.phase === "ready");
  useEffect(() => {
    if (!focused) return;
    setViewingMarmot(groupId);
    return () => {
      if (useMarmot.getState().viewing === groupId) setViewingMarmot(null);
    };
  }, [focused, groupId]);
  /** 届いた順（同じ秒のひとことを、届いた順に並べる） */
  const arrival = useRef(new Map<string, number>());
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const ids = useRef(new Set<string>());
  /** 読み直すたびに増える（履歴を読めなかったときの「もう一度読み込む」） */
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => {
    setError(null);
    setLoading(true);
    setAttempt((n) => n + 1);
  }, []);

  const add = useCallback(
    (rumor: ChatLine) => {
      if (ids.current.has(rumor.id)) return;
      ids.current.add(rumor.id);
      arrival.current.set(rumor.id, arrival.current.size + 1);
      const order = arrival.current;
      // 読み直しのあいだに、もう画面にある行が届き直しても 2 つ並べない
      setLines((list) => (list.some((l) => l.id === rumor.id) ? list : [...list, rumor]).sort((a, b) => a.created_at - b.created_at || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0) || byTime(a, b)));
    },
    [],
  );

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    let stop: (() => void) | null = null;
    ids.current = new Set();
    arrival.current = new Map();
    void (async () => {
      try {
        // 先に聞きはじめてから読む（読んでいるあいだに届いたものを落とさない）
        stop = await watchMarmotHistory(groupId, {
          added: (r) => alive && add(r),
          removed: (id) => {
            if (!alive) return;
            ids.current.delete(id);
            setLines((list) => list.filter((l) => l.id !== id));
          },
          cleared: () => {
            if (!alive) return;
            ids.current = new Set();
            setLines([]);
          },
        });
        if (!alive) return stop();
        const history = await loadMarmotHistory(groupId);
        if (!alive) return;
        for (const r of history) ids.current.add(r.id);
        setLines((list) => [...new Map([...history, ...list].map((l) => [l.id, l])).values()].sort(byTime));
        setError(null);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
      stop?.();
    };
  }, [groupId, ready, add, attempt]);

  return { lines, loading: loading || !ready, error, reload };
}
