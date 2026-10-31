// 保存したログイン（署名者）を、起動時に元どおり使えるようにする。
// NDK のセッションは起動時に Keychain の記録から署名者を作り直す（ndkSignerFromPayload）。そのとき：
// - アプリ内保存（Face ID）の署名者は、種類が登録されていないと作り直せず、黙って読み取り専用になる。
//   Release ビルドでは画面のファイル（login.tsx）は開くまで読み込まれないので、ここで先に登録する
// - リモート署名（NIP-46）は作り直しただけでは署名アプリからの返事を受け取らず、署名・復号が永遠に返らない。
//   作り直したらすぐに返事の待ち受けを始め、裏から戻ったときのつなぎ直し（nip46.ts の track）に入れる
import NDK, { NDKNip46Signer, registerSigner, type NDKEvent, type NDKSigner, type NDKSignerStatic } from "@nostr-dev-kit/ndk";

import "./biometricSigner";
import "./signCheck";
import { isPrompting, whenNotPrompting } from "./keyUnlock";
import { track } from "./nip46";
import { signerAppName } from "@/lib/deviceWords";
// Amethyst・細かい動き（書く）：秘密鍵（nsec1…）を書いたまま、人が書く種類のイベントに署名しない
import { assertNoSecret } from "@/lib/secretGuard";

/** 人が文を書く種類（プロフィール・投稿・チャット・記事・合図・予定など）。本文に秘密鍵があれば署名しない */
const WRITTEN_KINDS = new Set([0, 1, 9, 11, 20, 21, 22, 42, 1010, 1068, 1111, 1222, 1311, 30023, 30024, 30315, 31922, 31923]);

const restoreNip46 = {
  async fromPayload(payload: string, ndk?: NDK) {
    if (!ndk) throw new Error("NDK instance is required to deserialize NIP-46 signer");
    const signer = await NDKNip46Signer.fromPayload(payload, ndk);
    track(signer);
    // startListening は型の上では private だが、ログイン時（blockUntilReady）に NDK 自身が呼んでいるもの（nip46.ts が上限つきに替えている）
    (signer as unknown as { startListening: () => Promise<void> }).startListening().catch(() => {});
    return signer;
  },
};

registerSigner("nip46", restoreNip46 as unknown as NDKSignerStatic<NDKSigner>);

/** 署名アプリが返事をしないとき（アプリが閉じている・通信が切れたなど）に、待ち続けないための上限 */
export const SIGNER_TIMEOUT_MS = 45_000;

export class SignerTimeoutError extends Error {
  constructor() {
    super(`署名アプリから返事がありません。署名アプリ（${signerAppName} など）を開いてから、もう一度お試しください`);
  }
}

/**
 * 署名・暗号化を待つ処理に上限を付ける。Face ID・Touch ID・パスワードの画面が出ているあいだは数えず、
 * 閉じてから数え直す（本人が答えるのを待っているのは、署名アプリが黙っているのとは違う）
 */
export function withSignerTimeout<T>(promise: Promise<T>, ms = SIGNER_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelWait = () => {};
    const arm = () => {
      timer = setTimeout(() => {
        if (settled) return;
        if (isPrompting()) cancelWait = whenNotPrompting(arm);
        else {
          settled = true;
          reject(new SignerTimeoutError());
        }
      }, ms);
    };
    arm();
    const finish = () => {
      settled = true;
      if (timer) clearTimeout(timer);
      cancelWait();
    };
    promise.then(
      (v) => {
        if (settled) return;
        finish();
        resolve(v);
      },
      (e) => {
        if (settled) return;
        finish();
        reject(e);
      },
    );
  });
}

/** 書きはじめたあとに使うアカウントが替わった（そのまま署名すると、別のアカウントで出してしまう） */
export class AccountChangedError extends Error {
  constructor() {
    super("途中で使うアカウントが替わったので、送るのをやめました。もう一度お試しください");
  }
}

/**
 * 署名する（署名アプリが返事をしないときは待ち続けずに知らせる）。
 * イベントに書き手（pubkey）が決めてあれば、いまの署名者がその人のときだけ署名する。
 * フォローなどは、リレーから一覧を取り直すあいだ（数秒）にアカウントを切り替えると、切り替えた先のアカウントの一覧を
 * 前のアカウントのもので上書きしていた
 */
export async function signEvent(event: NDKEvent): Promise<void> {
  if (WRITTEN_KINDS.has(event.kind ?? -1)) assertNoSecret(event.content);
  const signer = event.ndk?.signer;
  if (!signer) {
    await withSignerTimeout(event.sign());
    return;
  }
  const current = (await withSignerTimeout(signer.user())).pubkey;
  if (event.pubkey && event.pubkey !== current) throw new AccountChangedError();
  await withSignerTimeout(event.sign(signer));
}

/**
 * 置き換え型のイベント（kind 0・3・10000 番台など）を、時刻を今にして署名してから公開する。
 * NDK の publishReplaceable は署名を待つ上限がないので使わない
 */
export async function signAndPublishReplaceable(event: NDKEvent, minCreatedAt = 0): Promise<void> {
  event.created_at = Math.max(Math.floor(Date.now() / 1000), minCreatedAt);
  event.id = "";
  event.sig = "";
  await signEvent(event);
  await event.publish();
}
