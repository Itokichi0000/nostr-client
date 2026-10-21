// Web 版。Keychain がないので、鍵は次のどちらかで持つ：
// - 保存しない：メモリにだけ置く（再読み込みで読み取り専用に戻る）
// - パスワードで暗号化して保存（NIP-49 ncryptsec）：このブラウザに暗号化した鍵だけを置き、
//   開き直したあと最初に署名・復号するときにパスワードを聞く。暗号化・復号は NDK（nostr-tools）に任せる
import NDK, {
  NDKPrivateKeySigner,
  NDKUser,
  registerSigner,
  type NDKEncryptionScheme,
  type NDKSigner,
  type NostrEvent,
} from "@nostr-dev-kit/ndk";

import { askPassword, UnlockDeclinedError } from "./keyUnlock";

const TYPE = "noroshi-ncryptsec";
/** 「あとで」と答えたあと、続けて届く頼み（DM の復号など）でまた聞かないための間 */
const DECLINE_COOLDOWN_MS = 30_000;

export class NDKBiometricKeySigner implements NDKSigner {
  private inner?: NDKPrivateKeySigner;
  private readonly _user: NDKUser;
  private unlocking?: Promise<NDKPrivateKeySigner>;
  private declinedAt = 0;

  private constructor(
    readonly pubkey: string,
    private readonly ncryptsec: string | null,
    inner?: NDKPrivateKeySigner,
    ndk?: NDK,
  ) {
    this.inner = inner;
    this._user = new NDKUser({ pubkey });
    if (ndk) this._user.ndk = ndk;
  }

  /** password があれば暗号化してこのブラウザに保存する。なければこのタブだけ */
  static async save(nsec: string, ndk?: NDK, opts: { password?: string } = {}): Promise<NDKBiometricKeySigner> {
    const inner = new NDKPrivateKeySigner(nsec.trim());
    const ncryptsec = opts.password ? inner.encryptToNcryptsec(opts.password) : null;
    return new NDKBiometricKeySigner(inner.pubkey, ncryptsec, inner, ndk);
  }
  static async forget(_pubkey: string) {}

  /** 保存するかどうか（ログイン方式の表示に使う） */
  get persisted(): boolean {
    return !!this.ncryptsec;
  }

  private async unlock(): Promise<NDKPrivateKeySigner> {
    if (this.inner) return this.inner;
    if (!this.ncryptsec) throw new Error("秘密鍵が見つかりません。もう一度ログインしてください");
    if (Date.now() - this.declinedAt < DECLINE_COOLDOWN_MS) throw new UnlockDeclinedError();
    this.unlocking ??= this.ask().finally(() => {
      this.unlocking = undefined;
    });
    return this.unlocking;
  }

  private async ask(): Promise<NDKPrivateKeySigner> {
    let error: string | undefined;
    for (;;) {
      let password: string;
      try {
        password = await askPassword(this.pubkey, error);
      } catch (e) {
        this.declinedAt = Date.now();
        throw e;
      }
      try {
        const signer = NDKPrivateKeySigner.fromNcryptsec(this.ncryptsec!, password);
        if (signer.pubkey !== this.pubkey) throw new Error("mismatch");
        this.inner = signer;
        return signer;
      } catch {
        error = "パスワードが違います";
      }
    }
  }

  /** 控えるために nsec を取り出す（暗号化して保存した鍵はパスワードを聞く） */
  async exportNsec(): Promise<string> {
    this.declinedAt = 0;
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
  /** 保存するのは暗号化した鍵（ncryptsec）だけ。保存しない鍵は空を返す（NDK は署名者を保存しない） */
  toPayload(): string {
    if (!this.ncryptsec) return "";
    return JSON.stringify({ type: TYPE, payload: JSON.stringify({ pubkey: this.pubkey, ncryptsec: this.ncryptsec }) });
  }
  static async fromPayload(payload: string, ndk?: NDK): Promise<NDKBiometricKeySigner> {
    const parsed = JSON.parse(payload) as { type: string; payload: string };
    if (parsed.type !== TYPE) throw new Error(`unexpected signer type ${parsed.type}`);
    const { pubkey, ncryptsec } = JSON.parse(parsed.payload) as { pubkey: string; ncryptsec: string };
    return new NDKBiometricKeySigner(pubkey, ncryptsec, undefined, ndk);
  }
}

registerSigner(TYPE, NDKBiometricKeySigner);
