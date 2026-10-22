import NDK from "@nostr-dev-kit/ndk";

import { DEV_RELAY_URL, METADATA_RELAYS } from "@/config/relays";
import { usePrefs } from "@/lib/prefs";
import { createCacheAdapter } from "./cache";
import { verifyInSlices } from "./sigQueue";
// 保存したログインを起動時に作り直せるよう、署名者の種類を先に登録する
import "./signers";

const hostOf = (url: string) => {
  try {
    return new URL(url.replace(/^ws/, "http")).hostname;
  } catch {
    return "";
  }
};

/**
 * 開発モードでつないでよいリレー：開発リレーと同じパソコンで動いているもの（ポートは問わない）。
 * 公開リレーには一切つながない。DM 用リレー（認証が要るもの）のまねなど、テスト用のリレーを横に立てられるように
 */
function isDevMachineRelay(url: string): boolean {
  const host = hostOf(url);
  return host !== "" && (host === hostOf(DEV_RELAY_URL) || host === "localhost" || host === "127.0.0.1");
}

/**
 * アプリ全体で 1 つだけの NDK。起動時の設定（リレーモード・リレー一覧）で作る。
 * リレーモードの切り替えは再起動後に反映する。
 */
function createNdk(): NDK {
  const { relayMode, relays } = usePrefs.getState();
  const dev = relayMode === "dev";

  const ndk = new NDK({
    // 開発モードではローカルのテストリレーだけに接続し、公開リレーには一切つながない。
    // NDK はこの配列をそのまま持ち、addExplicitRelay のたびに追記するので、設定の配列ではなく写しを渡す
    explicitRelayUrls: dev ? [DEV_RELAY_URL] : [...relays],
    // NIP-65（アウトボックス）: フォローしている人の書き込みリレーから読む
    enableOutboxModel: !dev,
    // 人のリレー一覧（kind 10002）を探すリレー（nostter の metadataRelays と同じ）
    outboxRelayUrls: dev ? [] : METADATA_RELAYS,
    autoConnectUserRelays: !dev,
    relayConnectionFilter: dev ? isDevMachineRelay : undefined,
    clientName: "noroshi",
    // 署名の確かめを少しずつに分ける（たくさん届いても画面が固まらないように）
    signatureVerificationFunction: verifyInSlices,
  });
  ndk.cacheAdapter = createCacheAdapter(ndk);
  return ndk;
}

export const ndk = createNdk();
