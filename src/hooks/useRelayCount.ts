import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";

import { ndk } from "@/nostr/ndk";
import { useActiveRelays } from "@/nostr/userRelays";

const connectedUrls = () => ndk.pool.connectedRelays().map((r) => r.url);

/** 接続中のリレーの URL 一覧 */
export function useConnectedRelays(): string[] {
  const [urls, setUrls] = useState<string[]>(connectedUrls);

  useEffect(() => {
    const update = () =>
      setUrls((prev) => {
        const next = connectedUrls();
        return prev.length === next.length && prev.every((u, i) => u === next[i]) ? prev : next;
      });
    ndk.pool.on("relay:connect", update);
    ndk.pool.on("relay:disconnect", update);
    // 接続の出入りを取りこぼしても数がずれたままにならないよう、ときどき数え直す
    const id = setInterval(update, 5000);
    return () => {
      ndk.pool.off("relay:connect", update);
      ndk.pool.off("relay:disconnect", update);
      clearInterval(id);
    };
  }, []);

  return urls;
}

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};

/**
 * urls のうち、つながっている数。数が変わったときだけ描き直す（公開リレーでは、ほかの人のリレーの一時的な接続が
 * 数秒おきに出入りするので、useConnectedRelays の一覧を見ると、そのたびに描き直す。設定の一覧の行など、数だけ要るところ用）
 */
export function useConnectedCount(urls: string[]): number {
  const key = urls.join("\n");
  const count = useMemo(() => {
    const want = new Set(key ? key.split("\n").map(norm) : []);
    return () => ndk.pool.connectedRelays().filter((r) => want.has(norm(r.url))).length;
  }, [key]);
  const [n, setN] = useState(count);
  useEffect(() => {
    const update = () => setN(count());
    update();
    ndk.pool.on("relay:connect", update);
    ndk.pool.on("relay:disconnect", update);
    const id = setInterval(update, 5000);
    return () => {
      ndk.pool.off("relay:connect", update);
      ndk.pool.off("relay:disconnect", update);
      clearInterval(id);
    };
  }, [count]);
  return n;
}

/**
 * 使うと決めたリレー（アプリのリレー＋NIP-65）のうち、つながっている数と全部の数。ホームの「N/M リレー」に使う。
 * 押したときの一覧（relayStatus.ts）と同じものを数える（前はほかの人のリレーへの一時的な接続まで数え、一覧は 6/8 なのに 8/8 と出ていた）
 */
export function useActiveRelayCount(): { lit: number; total: number } {
  const active = useActiveRelays((s) => s.urls);
  // 一時的なリレーの出入りでは数が変わらないことが多いので、数（数字）だけを置き場にして、変わったときだけ描き直す
  const count = useMemo(() => {
    const pick = () => (active.length > 0 ? active : (ndk.explicitRelayUrls ?? []));
    return () => {
      const urls = pick();
      const on = new Set(ndk.pool.connectedRelays().map((r) => norm(r.url)));
      return { lit: urls.filter((u) => on.has(norm(u))).length, total: urls.length };
    };
  }, [active]);
  const [lit, setLit] = useState(() => count().lit);
  const [total, setTotal] = useState(() => count().total);
  useEffect(() => {
    const update = () => {
      const n = count();
      setLit(n.lit);
      setTotal(n.total);
    };
    update();
    ndk.pool.on("relay:connect", update);
    ndk.pool.on("relay:disconnect", update);
    const id = setInterval(update, 5000);
    return () => {
      ndk.pool.off("relay:connect", update);
      ndk.pool.off("relay:disconnect", update);
      clearInterval(id);
    };
  }, [count]);
  return useMemo(() => ({ lit, total }), [lit, total]);
}

/**
 * 1 つでもリレーにつながっているか。一覧の画面は「つながっていない」の案内にしか使わないので、
 * 数ではなくこれを使う（公開リレーでは一時的なリレーの出入りが多く、数を見ると出入りのたびに一覧ごと描き直していた）
 */
export function useAnyRelayConnected(): boolean {
  const [any, setAny] = useState(() => ndk.pool.connectedRelays().length > 0);
  useEffect(() => {
    const update = () => setAny(ndk.pool.connectedRelays().length > 0);
    ndk.pool.on("relay:connect", update);
    ndk.pool.on("relay:disconnect", update);
    const id = setInterval(update, 5000);
    return () => {
      ndk.pool.off("relay:connect", update);
      ndk.pool.off("relay:disconnect", update);
      clearInterval(id);
    };
  }, []);
  return any;
}
