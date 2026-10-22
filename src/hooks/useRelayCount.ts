import { useEffect, useState } from "react";

import { ndk } from "@/nostr/ndk";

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

/** 接続中のリレー数 */
export function useRelayCount(): number {
  return useConnectedRelays().length;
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
