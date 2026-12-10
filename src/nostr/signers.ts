// 保存したログイン（署名者）を、起動時に元どおり使えるようにする。
// NDK のセッションは起動時に Keychain の記録から署名者を作り直す（ndkSignerFromPayload）。そのとき：
// - アプリ内保存（Face ID）の署名者は、種類が登録されていないと作り直せず、黙って読み取り専用になる。
//   Release ビルドでは画面のファイル（login.tsx）は開くまで読み込まれないので、ここで先に登録する
// - リモート署名（NIP-46）は作り直しただけでは署名アプリからの返事を受け取らず、署名・復号が永遠に返らない。
//   作り直したらすぐに返事の待ち受けを始め、裏から戻ったときのつなぎ直し（nip46.ts の track）に入れる
// - ブラウザ拡張（NIP-07）は、NDK の記録に公開鍵がなく、作り直すと拡張がいま選んでいるアカウントをそのまま使ってしまう
//   （拡張で別のアカウントに切り替えていると、画面は前のアカウントのまま、別の人として署名していた）。
//   記録に公開鍵を入れ、作り直すときに拡張の公開鍵と比べて、違えば作り直さない（ログインを読み込めなかったわけを出す）
import NDK, { NDKNip07Signer, NDKNip46Signer, registerSigner, type NDKEvent, type NDKSigner, type NDKSignerStatic } from "@nostr-dev-kit/ndk";
import { loadSessionsFromStorage, saveSessionsToStorage } from "@nostr-dev-kit/react";
import { Platform } from "react-native";

import "./biometricSigner";
import "./signCheck";
// Android の署名アプリ（NIP-55。Amber など）の署名者も、起動の最初に登録する（NDK のセッションが作り直せるように）
import "./nip55";
import { isPrompting, whenNotPrompting } from "./keyUnlock";
import { track } from "./nip46";
import { sessionStorage, sessionStorageReady } from "./sessionStorage";
import { signerAppName } from "@/lib/deviceWords";
// Amethyst・細かい動き（書く）：秘密鍵（nsec1…）を書いたまま、人が書く種類のイベントに署名しない
import { assertNoSecret } from "@/lib/secretGuard";
import { t } from "@/i18n";

/**
 * 人が文を書く種類（プロフィール・投稿・チャット・記事・合図・予定・アカウントを消すわけ・アプリのデータ・ライブ配信・
 * チャンネル・人のリスト・絵文字パックなど）。本文かタグ（題・説明）に秘密鍵があれば署名しない
 */
const WRITTEN_KINDS = new Set([
  0, 1, 9, 11, 20, 21, 22, 40, 41, 42, 62, 1010, 1068, 1111, 1222, 1311, 9041, 30000, 30006, 30023, 30024, 30030, 30078, 30311, 30312, 30315, 31922, 31923,
]);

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

const HEX64 = /^[0-9a-f]{64}$/;

/** ブラウザ拡張で選んでいるアカウントが、ログインしたアカウントと違う */
export class ExtensionAccountError extends Error {
  constructor() {
    super(t("ブラウザ拡張で選んでいるアカウントが、ログインしたアカウントと違います。拡張のアカウントを戻すか、ログインし直してください"));
  }
}

// 記録に公開鍵を入れる（NDK の記録は { type: "nip07", payload: "" } だけ）
NDKNip07Signer.prototype.toPayload = function (this: NDKNip07Signer) {
  const pubkey = (this as unknown as { _pubkey?: string })._pubkey;
  return JSON.stringify({ type: "nip07", payload: pubkey && HEX64.test(pubkey) ? pubkey : "" });
};

const restoreNip07 = {
  async fromPayload(payload: string, ndk?: NDK) {
    const parsed = readPayload(payload);
    if (parsed?.type !== "nip07") throw new Error(`Invalid payload type: expected 'nip07', got ${String(parsed?.type)}`);
    const signer = new NDKNip07Signer(undefined, ndk);
    const want = typeof parsed.payload === "string" && HEX64.test(parsed.payload) ? parsed.payload : null;
    // NDK もこのあとすぐ拡張に公開鍵を聞く（signer.user()。聞いた答えは覚えるので、2 回は聞かない）
    if (want && (await signer.user()).pubkey !== want) throw new ExtensionAccountError();
    return signer;
  },
};

registerSigner("nip07", restoreNip07 as unknown as NDKSignerStatic<NDKSigner>);

function readPayload(payload: string): { type?: string; payload?: unknown } | null {
  try {
    return JSON.parse(payload) as { type?: string; payload?: unknown };
  } catch {
    return null;
  }
}

/** 前の版の記録（公開鍵のない NIP-07）に、その記録のアカウントの公開鍵を入れる（NDK が作り直す前に、1 回だけ） */
function upgradeNip07Records() {
  if (Platform.OS !== "web") return;
  try {
    const sessions = loadSessionsFromStorage(sessionStorage);
    let changed = false;
    for (const s of sessions) {
      if (!s.signerPayload || !HEX64.test(s.pubkey)) continue;
      const p = readPayload(s.signerPayload);
      if (p?.type !== "nip07" || p.payload) continue;
      s.signerPayload = JSON.stringify({ type: "nip07", payload: s.pubkey });
      changed = true;
    }
    if (changed) saveSessionsToStorage(sessionStorage, sessions);
  } catch {
    // 読めなくても起動は続ける
  }
}
// Web 版は記録を暗号化して置くので、開き終えてから（NDK がセッションを読み込む前に解ける）
void sessionStorageReady.then(upgradeNip07Records);

/** 署名アプリが返事をしないとき（アプリが閉じている・通信が切れたなど）に、待ち続けないための上限 */
export const SIGNER_TIMEOUT_MS = 45_000;

export class SignerTimeoutError extends Error {
  constructor() {
    super(t("署名アプリから返事がありません。署名アプリ（{app} など）を開いてから、もう一度お試しください", { app: signerAppName }));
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
    super(t("途中で使うアカウントが替わったので、送るのをやめました。もう一度お試しください"));
  }
}

/**
 * 署名する（署名アプリが返事をしないときは待ち続けずに知らせる）。
 * イベントに書き手（pubkey）が決めてあれば、いまの署名者がその人のときだけ署名する。
 * フォローなどは、リレーから一覧を取り直すあいだ（数秒）にアカウントを切り替えると、切り替えた先のアカウントの一覧を
 * 前のアカウントのもので上書きしていた
 */
export async function signEvent(event: NDKEvent): Promise<void> {
  // 題・説明などをタグに書く種類（ライブ配信・人のリスト・絵文字パック）もあるので、タグの値も見る
  if (WRITTEN_KINDS.has(event.kind ?? -1)) assertNoSecret(event.content, ...event.tags.flatMap((t) => t.slice(1)));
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
 * NDK の publishReplaceable は署名を待つ上限がないので使わない。
 * 送るのは publishFast（1 つ目のリレーが受け取ったら返り、残りは裏で送る。届かなかったリレーには、つながったら送る）。
 * 前は NDK の publish で、送り先を決めるのに書いた人のリレー一覧を取りに行き（1〜4 秒）、全部のリレーの返事を待っていたので、
 * フォロー・ミュート・リレー一覧の変更が終わるまで数秒〜十数秒かかっていた。どのリレーにも届かなければ PublishError
 */
export async function signAndPublishReplaceable(event: NDKEvent, minCreatedAt = 0): Promise<void> {
  event.created_at = Math.max(Math.floor(Date.now() / 1000), minCreatedAt);
  event.id = "";
  event.sig = "";
  await signEvent(event);
  // ndk.ts がこのファイルを起動の最初に読むので、送る部品（ndk.ts を読む）はここで読む（読み込みの輪を作らない）
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { publishFast } = require("./publishFast") as typeof import("./publishFast");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { replaceableRelaySet } = require("./publishTargets") as typeof import("./publishTargets");
  await publishFast(event, { relaySet: replaceableRelaySet(event) });
}
