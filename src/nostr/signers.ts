// 保存したログイン（署名者）を、起動時に元どおり使えるようにする。
// NDK のセッションは起動時に Keychain の記録から署名者を作り直す（ndkSignerFromPayload）。そのとき：
// - アプリ内保存（Face ID）の署名者は、種類が登録されていないと作り直せず、黙って読み取り専用になる。
//   Release ビルドでは画面のファイル（login.tsx）は開くまで読み込まれないので、ここで先に登録する
// - リモート署名（NIP-46）は作り直しただけでは署名アプリからの返事を受け取らず、署名・復号が永遠に返らない。
//   作り直したらすぐに返事の待ち受けを始める
import NDK, { NDKNip46Signer, registerSigner, type NDKSigner, type NDKSignerStatic } from "@nostr-dev-kit/ndk";

import "./biometricSigner";

const restoreNip46 = {
  async fromPayload(payload: string, ndk?: NDK) {
    if (!ndk) throw new Error("NDK instance is required to deserialize NIP-46 signer");
    const signer = await NDKNip46Signer.fromPayload(payload, ndk);
    // startListening は型の上では private だが、ログイン時（blockUntilReady）に NDK 自身が呼んでいるもの
    (signer as unknown as { startListening: () => Promise<void> }).startListening().catch(() => {});
    return signer;
  },
};

registerSigner("nip46", restoreNip46 as unknown as NDKSignerStatic<NDKSigner>);

/** 署名アプリが返事をしないとき（アプリが閉じている・通信が切れたなど）に、待ち続けないための上限 */
export const SIGNER_TIMEOUT_MS = 45_000;

export class SignerTimeoutError extends Error {
  constructor() {
    super("署名アプリから返事がありません。署名アプリ（Clave など）を開いてから、もう一度お試しください");
  }
}

/** 署名・暗号化を待つ処理に上限を付ける */
export function withSignerTimeout<T>(promise: Promise<T>, ms = SIGNER_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SignerTimeoutError()), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
