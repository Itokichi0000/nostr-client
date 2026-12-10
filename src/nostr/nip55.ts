// Android の署名アプリ（NIP-55。Amber など）の署名者。秘密鍵はアプリに持たず、署名・暗号化・復号を署名アプリに頼む。
// 窓口はネイティブの部品 modules/nip55-signer（Android だけ。iPhone・Web・前のビルドでは使えない＝ nip55Available() が false）。
//
// - まず ContentResolver で頼む（本人が署名アプリで「いつも許可」にしていれば、画面を出さずに返る）
// - 答えられないとき（null）は、アプリが前にあるときだけ Intent で頼む（署名アプリの画面が出る）。裏にいるときは頼まない
// - 本人が断ったら（rejected）、Intent に切り替えずに「拒否されました」で止める
// - 返ってきた署名は、頼んだイベントに合っているかを確かめる（signCheck.ts の signatureMatches）
import NDK, { NDKUser, registerSigner, type NDKEncryptionScheme, type NDKSigner, type NDKSignerStatic, type NostrEvent } from "@nostr-dev-kit/ndk";
import { requireOptionalNativeModule } from "expo";
import { getEventHash } from "nostr-tools/pure";
import { AppState, Platform } from "react-native";

import { t } from "@/i18n";
import { NIP55_METHODS, isPackageName, nip55Permissions, readPubkeyResult, readSignature, readText, type Nip55Type } from "./nip55Math";
import { SignatureMismatchError, SignerRejectedError, signatureMatches } from "./signCheck";

type IntentReply = {
  ok: boolean;
  rejected?: boolean;
  result?: string | null;
  signature?: string | null;
  event?: string | null;
  package?: string | null;
};
type QueryReply = { rejected?: boolean; result?: string | null; event?: string | null } | null;

type NativeNip55 = {
  listSigners(): { packageName: string; label: string }[];
  request(type: string, content: string, extras: Record<string, string>, packageName: string | null): Promise<IntentReply>;
  query(packageName: string, method: string, args: string[]): Promise<QueryReply>;
};

const native: NativeNip55 | null = Platform.OS === "android" ? requireOptionalNativeModule<NativeNip55>("Nip55Signer") : null;

const TYPE = "nip55";
/** 断られたあと、続けて届く復号の頼み（たまっていた DM）でまた署名アプリを開かない間 */
const DECLINE_COOLDOWN_MS = 30_000;

export { SignerRejectedError };

/** 署名アプリがない・答えられない */
export class Nip55UnavailableError extends Error {}

/** この端末で NIP-55 の署名アプリを使えるか（Android の新しいビルドだけ） */
export function nip55Available(): boolean {
  return !!native;
}

/** この端末に入っている署名アプリ */
export function listNip55Signers(): { packageName: string; label: string }[] {
  if (!native) return [];
  try {
    return native.listSigners().filter((s) => isPackageName(s.packageName));
  } catch {
    return [];
  }
}

// 署名アプリの画面（Intent）は 1 つずつ出す（重ねると、どの答えがどの頼みのものかわからなくなる）
let intentChain: Promise<unknown> = Promise.resolve();
function viaIntent(type: Nip55Type, content: string, extras: Record<string, string>, pkg: string | null): Promise<IntentReply> {
  if (!native) return Promise.reject(new Nip55UnavailableError(t("この端末では署名アプリ（NIP-55）を使えません")));
  const run = async () => {
    if (AppState.currentState !== "active") {
      throw new Nip55UnavailableError(t("Noroshi を開いているときに、署名アプリで承認してください"));
    }
    try {
      return await native.request(type, content, extras, pkg);
    } catch {
      throw new Nip55UnavailableError(t("署名アプリを開けませんでした。Amber などの署名アプリが入っているか確かめてください"));
    }
  };
  const job = intentChain.then(run, run);
  intentChain = job.catch(() => {});
  return job;
}

/**
 * 署名アプリでログインする（get_public_key）。署名アプリの画面で、求める権限を本人が決める。
 * 署名アプリが 2 つ以上あれば、Android が選ぶ画面を出す
 */
export async function loginWithNip55(perms: string, ndk: NDK): Promise<NDKNip55Signer> {
  if (!native) throw new Nip55UnavailableError(t("この端末では署名アプリ（NIP-55）を使えません"));
  const signers = listNip55Signers();
  if (signers.length === 0) {
    throw new Nip55UnavailableError(
      t("署名アプリ（Amber など）が見つかりませんでした。Amber を入れるか、下のリモート署名・秘密鍵でログインしてください"),
    );
  }
  const pkg = signers.length === 1 ? signers[0].packageName : null;
  const reply = await viaIntent("get_public_key", "", { permissions: JSON.stringify(nip55Permissions(perms)) }, pkg);
  if (!reply.ok || reply.rejected) throw new SignerRejectedError();
  const pubkey = readPubkeyResult(reply.result);
  const used = isPackageName(reply.package) ? reply.package : pkg;
  if (!pubkey) throw new Error(t("署名アプリから公開鍵を受け取れませんでした"));
  if (!used || !signers.some((s) => s.packageName === used)) throw new Error(t("どの署名アプリが答えたのかわかりませんでした。もう一度お試しください"));
  return new NDKNip55Signer(pubkey, used, ndk);
}

export class NDKNip55Signer implements NDKSigner {
  private readonly _user: NDKUser;
  private declinedAt = 0;

  constructor(
    readonly pubkey: string,
    readonly packageName: string,
    ndk?: NDK,
  ) {
    this._user = new NDKUser({ pubkey });
    if (ndk) this._user.ndk = ndk;
  }

  /** 署名アプリの名前（画面に出す） */
  get label(): string {
    return listNip55Signers().find((s) => s.packageName === this.packageName)?.label ?? this.packageName;
  }

  /**
   * ContentResolver → だめなら Intent の順に頼む。
   * 断られたら止める（Intent に切り替えない）。cooldown は、続けて届く頼み（復号）で画面を出し続けないため
   */
  private async ask(type: Nip55Type, content: string, other: string, cooldown: boolean): Promise<IntentReply> {
    if (!native) throw new Nip55UnavailableError(t("この端末では署名アプリ（NIP-55）を使えません"));
    if (cooldown && Date.now() - this.declinedAt < DECLINE_COOLDOWN_MS) throw new SignerRejectedError();
    let q: QueryReply = null;
    try {
      q = await native.query(this.packageName, NIP55_METHODS[type], [content, other, this.pubkey]);
    } catch {
      q = null;
    }
    if (q?.rejected) {
      this.declinedAt = Date.now();
      throw new SignerRejectedError();
    }
    if (q && (q.result || q.event)) return { ok: true, result: q.result, event: q.event };
    const extras: Record<string, string> = { current_user: this.pubkey };
    if (other) extras.pubkey = other;
    const reply = await viaIntent(type, content, extras, this.packageName);
    if (!reply.ok || reply.rejected) {
      this.declinedAt = Date.now();
      throw new SignerRejectedError();
    }
    return reply;
  }

  async blockUntilReady(): Promise<NDKUser> {
    return this._user;
  }
  async user(): Promise<NDKUser> {
    return this._user;
  }
  get userSync(): NDKUser {
    return this._user;
  }

  async sign(event: NostrEvent): Promise<string> {
    if (event.pubkey && event.pubkey !== this.pubkey) throw new SignatureMismatchError("remote");
    if (typeof event.kind !== "number") throw new Error("event kind is missing");
    const raw = { kind: event.kind, created_at: event.created_at, tags: event.tags, content: event.content, pubkey: this.pubkey };
    const id = getEventHash(raw);
    const reply = await this.ask("sign_event", JSON.stringify({ ...raw, id }), "", false);
    const sig = readSignature(reply);
    if (!sig || !signatureMatches({ ...event, pubkey: this.pubkey }, sig)) throw new SignatureMismatchError("remote");
    return sig;
  }

  async encryptionEnabled(): Promise<NDKEncryptionScheme[]> {
    return ["nip04", "nip44"];
  }

  async encrypt(recipient: NDKUser, value: string, scheme: NDKEncryptionScheme = "nip44"): Promise<string> {
    const reply = await this.ask(scheme === "nip04" ? "nip04_encrypt" : "nip44_encrypt", value, recipient.pubkey, false);
    const out = readText(reply);
    if (!out) throw new Error(t("署名アプリから暗号文を受け取れませんでした"));
    return out;
  }

  async decrypt(sender: NDKUser, value: string, scheme: NDKEncryptionScheme = "nip44"): Promise<string> {
    const reply = await this.ask(scheme === "nip04" ? "nip04_decrypt" : "nip44_decrypt", value, sender.pubkey, true);
    const out = readText(reply);
    if (out === null) throw new Error(t("署名アプリから復号した文を受け取れませんでした"));
    return out;
  }

  /** 保存するのは公開鍵と署名アプリのパッケージ名だけ（鍵は署名アプリの中） */
  toPayload(): string {
    return JSON.stringify({ type: TYPE, payload: JSON.stringify({ pubkey: this.pubkey, package: this.packageName }) });
  }

  static async fromPayload(payload: string, ndk?: NDK): Promise<NDKNip55Signer> {
    const outer = JSON.parse(payload) as { type?: string; payload?: string };
    if (outer.type !== TYPE || typeof outer.payload !== "string") throw new Error(`unexpected signer type ${String(outer.type)}`);
    const inner = JSON.parse(outer.payload) as { pubkey?: unknown; package?: unknown };
    const pubkey = readPubkeyResult(inner.pubkey);
    if (!pubkey || !isPackageName(inner.package)) throw new Error("invalid nip55 payload");
    if (!native) throw new Nip55UnavailableError(t("この端末では署名アプリ（NIP-55）を使えません"));
    const pkg = inner.package;
    if (!listNip55Signers().some((s) => s.packageName === pkg)) {
      throw new Nip55UnavailableError(t("ログインに使った署名アプリが見つかりません。入れ直すか、ログインし直してください"));
    }
    return new NDKNip55Signer(pubkey, pkg, ndk);
  }
}

registerSigner(TYPE, NDKNip55Signer as unknown as NDKSignerStatic<NDKSigner>);
