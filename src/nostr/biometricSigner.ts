// アプリ内保存（ログイン方式3）の署名者。nsec は Keychain に「生体認証が必要」な項目として保存し、
// 署名のたびに Face ID で取り出す。署名そのものは NDK の NDKPrivateKeySigner に任せる（自前の暗号処理はしない）。
import NDK, {
  NDKPrivateKeySigner,
  NDKUser,
  registerSigner,
  type NDKEncryptionScheme,
  type NDKSigner,
  type NostrEvent,
} from "@nostr-dev-kit/ndk";
import * as SecureStore from "expo-secure-store";

const TYPE = "sats-os-biometric";
const keyName = (pubkey: string) => `nsec.${pubkey}`;
/** 1 回の操作（例: DM 送信＝封筒の署名＋暗号化）で何度も Face ID を出さないための猶予（使うたびに延びる） */
const UNLOCK_MS = 30_000;

export class NDKBiometricKeySigner implements NDKSigner {
  private unlocked?: { signer: NDKPrivateKeySigner; until: number };
  private readonly _user: NDKUser;

  constructor(
    readonly pubkey: string,
    ndk?: NDK,
  ) {
    this._user = new NDKUser({ pubkey });
    if (ndk) this._user.ndk = ndk;
  }

  /** nsec を Keychain に保存して署名者を作る。保存時にも Face ID を求める（password は Web 版だけで使う） */
  static async save(nsec: string, ndk?: NDK, _opts: { password?: string } = {}): Promise<NDKBiometricKeySigner> {
    const inner = new NDKPrivateKeySigner(nsec.trim());
    const pubkey = inner.pubkey;
    await SecureStore.setItemAsync(keyName(pubkey), inner.privateKey, {
      requireAuthentication: true,
      authenticationPrompt: "秘密鍵を Keychain に保存します",
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    return new NDKBiometricKeySigner(pubkey, ndk);
  }

  /** 保存するかどうか（iPhone は Keychain にいつも保存する） */
  get persisted(): boolean {
    return true;
  }

  /** ログアウト時に Keychain から消す */
  static async forget(pubkey: string) {
    await SecureStore.deleteItemAsync(keyName(pubkey)).catch(() => {});
  }

  private unlocking?: Promise<NDKPrivateKeySigner>;

  private async unlock(): Promise<NDKPrivateKeySigner> {
    if (this.unlocked && this.unlocked.until > Date.now()) {
      // 続けて使っている間（DM をまとめて復号するときなど）は、そのたびに Face ID を出さない
      this.unlocked.until = Date.now() + UNLOCK_MS;
      return this.unlocked.signer;
    }
    // 同時に何か所から頼まれても（DM の送信は 2 通を同時に包むなど）、Face ID は 1 回だけ出す
    this.unlocking ??= this.readKey().finally(() => {
      this.unlocking = undefined;
    });
    return this.unlocking;
  }

  private async readKey(): Promise<NDKPrivateKeySigner> {
    const hex = await SecureStore.getItemAsync(keyName(this.pubkey), {
      requireAuthentication: true,
      authenticationPrompt: "署名のために Face ID で確認します",
    });
    if (!hex) throw new Error("秘密鍵が見つかりません。もう一度ログインしてください");
    const signer = new NDKPrivateKeySigner(hex);
    this.unlocked = { signer, until: Date.now() + UNLOCK_MS };
    return signer;
  }

  /** 控えるために nsec を取り出す（Face ID で確かめる） */
  async exportNsec(): Promise<string> {
    return (await this.unlock()).nsec;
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
    return (await this.unlock()).sign(event);
  }
  async encryptionEnabled(): Promise<NDKEncryptionScheme[]> {
    return ["nip04", "nip44"];
  }
  async encrypt(recipient: NDKUser, value: string, scheme?: NDKEncryptionScheme): Promise<string> {
    return (await this.unlock()).encrypt(recipient, value, scheme);
  }
  async decrypt(sender: NDKUser, value: string, scheme?: NDKEncryptionScheme): Promise<string> {
    return (await this.unlock()).decrypt(sender, value, scheme);
  }
  /** 保存するのは公開鍵だけ（nsec は Keychain の別項目） */
  toPayload(): string {
    return JSON.stringify({ type: TYPE, payload: this.pubkey });
  }
  static async fromPayload(payload: string, ndk?: NDK): Promise<NDKBiometricKeySigner> {
    const parsed = JSON.parse(payload) as { type: string; payload: string };
    if (parsed.type !== TYPE) throw new Error(`unexpected signer type ${parsed.type}`);
    return new NDKBiometricKeySigner(parsed.payload, ndk);
  }
}

registerSigner(TYPE, NDKBiometricKeySigner);
