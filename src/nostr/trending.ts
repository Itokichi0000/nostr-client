// 話題の投稿（nostr.band の trending API）。直近 24 時間でよく反応された投稿の id を取り、本文はリレーから読む
import { useCallback, useEffect, useState } from "react";

const TRENDING_URL = "https://api.nostr.band/v0/trending/notes";
/** id を持っていそうなリレー（nostr.band は自分のリレーに集めた投稿から選んでいる） */
export const TRENDING_RELAYS = ["wss://relay.nostr.band", "wss://nos.lol", "wss://relay.damus.io"];
const TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 8000;

let cache: { at: number; ids: string[] } | null = null;

async function fetchTrending(): Promise<string[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.ids;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(TRENDING_URL, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { notes?: { id?: string; event?: { id?: string } }[] };
    const ids = (json.notes ?? [])
      .map((n) => n.id ?? n.event?.id)
      .filter((id): id is string => typeof id === "string" && /^[0-9a-f]{64}$/.test(id));
    cache = { at: Date.now(), ids };
    return ids;
  } finally {
    clearTimeout(timer);
  }
}

/** 話題の投稿の id。取得できなかったときは error */
export function useTrendingIds(enabled: boolean) {
  const [state, setState] = useState<{ ids: string[] | null; error: boolean }>({ ids: null, error: false });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetchTrending()
      .then((ids) => alive && setState({ ids, error: false }))
      .catch(() => alive && setState({ ids: null, error: true }));
    return () => {
      alive = false;
    };
  }, [enabled, nonce]);
  const reload = useCallback(() => {
    cache = null;
    setState({ ids: null, error: false });
    setNonce((n) => n + 1);
  }, []);
  return { ...state, reload };
}
