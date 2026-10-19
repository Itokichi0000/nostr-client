// Web 版（画面確認用）。Keychain がないので鍵はメモリにだけ置き、保存しない（再読み込みで読み取り専用に戻る）
import NDK, {
  NDKPrivateKeySigner,
  NDKUser,
  type NDKEncryptionScheme,
  type NDKSigner,
  type NostrEvent,
} from "@nostr-dev-kit/ndk";

export class NDKBiometricKeySigner implements NDKSigner {
  private readonly inner: NDKPrivateKeySigner;

  private constructor(inner: NDKPrivateKeySigner) {
    this.inner = inner;
  }

  static async save(nsec: string, _ndk?: NDK): Promise<NDKBiometricKeySigner> {
    return new NDKBiometricKeySigner(new NDKPrivateKeySigner(nsec.trim()));
  }
  static async forget(_pubkey: string) {}

  get pubkey(): string {
    return this.inner.pubkey;
  }
  blockUntilReady(): Promise<NDKUser> {
    return this.inner.blockUntilReady();
  }
  user(): Promise<NDKUser> {
    return this.inner.user();
  }
  get userSync(): NDKUser {
    return this.inner.userSync;
  }
  sign(event: NostrEvent): Promise<string> {
    return this.inner.sign(event);
  }
  async encryptionEnabled(): Promise<NDKEncryptionScheme[]> {
    return ["nip04", "nip44"];
  }
  encrypt(recipient: NDKUser, value: string, scheme?: NDKEncryptionScheme): Promise<string> {
    return this.inner.encrypt(recipient, value, scheme);
  }
  decrypt(sender: NDKUser, value: string, scheme?: NDKEncryptionScheme): Promise<string> {
    return this.inner.decrypt(sender, value, scheme);
  }
  /** 空を返すと NDK は署名者を保存しない（再読み込み後は読み取り専用になる） */
  toPayload(): string {
    return "";
  }
}
