// Web 版。Keychain がないので、鍵は次のどちらかで持つ：
// - 保存しない：メモリにだけ置く（再読み込みで読み取り専用に戻る）
// - パスワードで暗号化して保存（NIP-49 ncryptsec）：このブラウザに暗号化した鍵だけを置き、
//   開き直したあと最初に署名・復号するときにパスワードを聞く。暗号化・復号は NDK（nostr-tools）に任せる
// Mac 版（desktop/、Electron）では、鍵を Mac のキーチェーンで守って保存する（暗号化は Electron の safeStorage）。
// 取り出すのはアプリを開いたあと 1 回だけで、そのとき Touch ID で確かめる。10 分以上アプリを隠していたら手放す
import NDK, {
  NDKPrivateKeySigner,
  NDKUser,
  registerSigner,
  type NDKEncryptionScheme,
  type NDKSigner,
  type NostrEvent,
} from "@nostr-dev-kit/ndk";

import { desktop } from "@/lib/desktop";
import { askPassword, trackPrompt, UnlockDeclinedError } from "./keyUnlock";
import { t } from "@/i18n";

const TYPE = "noroshi-ncryptsec";
/**
 * ncryptsec の scrypt の重さ（2^18 回。NDK・nostr-tools の既定は 2^16）。暗号化した鍵が読まれても、
 * パスワードを手元で試すのに時間がかかるように。開くときも同じだけかかる（パソコンで数秒）
 */
export const NCRYPTSEC_LOGN = 18;
/** Mac 版：キーチェーンで守って保存した鍵（中身は公開鍵だけ。鍵そのものは Mac 版の保存先にある） */
const DESKTOP_TYPE = "noroshi-desktop-key";
/** Mac 版：これより長くアプリを隠していたら、鍵を手放して次に使うときにまた Touch ID で確かめる */
const LOCK_AFTER_HIDDEN_MS = 10 * 60_000;

/** Mac 版で鍵を取り出したままの署名者 */
const unlockedDesktop = new Set<NDKBiometricKeySigner>();
/** 作った署名者（ログアウトで、手元の鍵を手放すため） */
const allSigners = new Set<NDKBiometricKeySigner>();
let hiddenAt: number | null = null;
if (typeof document !== "undefined" && desktop()) {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else {
      if (hiddenAt !== null && Date.now() - hiddenAt > LOCK_AFTER_HIDDEN_MS) for (const s of unlockedDesktop) s.lock();
      hiddenAt = null;
    }
  });
}
/** 「あとで」と答えたあと、続けて届く頼み（DM の復号など）でまた聞かないための間 */
const DECLINE_COOLDOWN_MS = 30_000;

export class NDKBiometricKeySigner implements NDKSigner {
  private inner?: NDKPrivateKeySigner;
  private readonly _user: NDKUser;
  private unlocking?: Promise<NDKPrivateKeySigner>;
  private declinedAt = 0;
  /** ログアウトのたびに増やす。手放したあとに終わった Touch ID・パスワードの結果を持たないため */
  private generation = 0;

  private constructor(
    readonly pubkey: string,
    private readonly ncryptsec: string | null,
    inner?: NDKPrivateKeySigner,
    ndk?: NDK,
    /** Mac 版：キーチェーンに保存した鍵 */
    private readonly inKeychain = false,
  ) {
    this.inner = inner;
    this._user = new NDKUser({ pubkey });
    if (ndk) this._user.ndk = ndk;
    if (inKeychain && inner) unlockedDesktop.add(this);
    allSigners.add(this);
  }

  /**
   * password があれば暗号化してこのブラウザに保存する。なければこのタブだけ。
   * Mac 版では、パスワードは使わずキーチェーンで守って保存する
   */
  static async save(nsec: string, ndk?: NDK, opts: { password?: string } = {}): Promise<NDKBiometricKeySigner> {
    const inner = new NDKPrivateKeySigner(nsec.trim());
    const d = desktop();
    if (d) {
      await d.keys.save(inner.pubkey, inner.nsec);
      return new NDKBiometricKeySigner(inner.pubkey, null, inner, ndk, true);
    }
    const ncryptsec = opts.password ? inner.encryptToNcryptsec(opts.password, NCRYPTSEC_LOGN) : null;
    return new NDKBiometricKeySigner(inner.pubkey, ncryptsec, inner, ndk);
  }
  /** ログアウト：手元の鍵を手放し、Mac 版ではキーチェーンに保存した鍵も消す */
  static async forget(pubkey: string) {
    for (const s of allSigners)
      if (s.pubkey === pubkey) {
        s.generation += 1;
        s.inner = undefined;
        s.unlocking = undefined;
        unlockedDesktop.delete(s);
        allSigners.delete(s);
      }
    await desktop()?.keys.remove(pubkey).catch(() => {});
  }

  /** 保存するかどうか（ログイン方式の表示に使う） */
  /** いま Touch ID・パスワードを聞かずに署名できるか（鍵を取り出してある） */
  get ready(): boolean {
    return !!this.inner;
  }

  get persisted(): boolean {
    return this.inKeychain || !!this.ncryptsec;
  }

  /** 鍵を手放す（Mac 版で長くアプリを隠していたとき）。次に使うときにまた取り出す */
  lock() {
    if (!this.inKeychain) return;
    this.inner = undefined;
    unlockedDesktop.delete(this);
  }

  private async unlock(): Promise<NDKPrivateKeySigner> {
    if (this.inner) return this.inner;
    if (this.inKeychain) {
      this.unlocking ??= this.loadFromKeychain().finally(() => {
        this.unlocking = undefined;
      });
      return this.unlocking;
    }
    if (!this.ncryptsec) throw new Error(t("秘密鍵が見つかりません。もう一度ログインしてください"));
    if (Date.now() - this.declinedAt < DECLINE_COOLDOWN_MS) throw new UnlockDeclinedError();
    this.unlocking ??= this.ask().finally(() => {
      this.unlocking = undefined;
    });
    return this.unlocking;
  }

  /** Mac 版：キーチェーンから取り出す（Touch ID で確かめる。断ったら署名しない） */
  private async loadFromKeychain(): Promise<NDKPrivateKeySigner> {
    const d = desktop();
    if (!d) throw new Error(t("Mac 版のキーチェーンが使えません"));
    if (Date.now() - this.declinedAt < DECLINE_COOLDOWN_MS) throw new UnlockDeclinedError();
    const generation = this.generation;
    const signer = await this.readKeychain();
    // 待っているあいだにログアウトした（その結果は持たない）
    if (generation !== this.generation) throw new UnlockDeclinedError();
    this.inner = signer;
    unlockedDesktop.add(this);
    return signer;
  }

  /** Mac 版：キーチェーンから読む（Touch ID）。断ったときの英語の文はそのまま出さない */
  private async readKeychain(purpose?: "export"): Promise<NDKPrivateKeySigner> {
    const d = desktop();
    if (!d) throw new Error(t("Mac 版のキーチェーンが使えません"));
    let nsec: string;
    try {
      nsec = await trackPrompt(d.keys.load(this.pubkey, purpose));
    } catch (e) {
      this.declinedAt = Date.now();
      // こちらで書いた文（鍵が見つからない・キーチェーンが使えない）はそのまま、Touch ID を断ったなどは言い換える
      const message = e instanceof Error ? e.message : "";
      throw /[ぁ-んァ-ン一-龠]/.test(message) ? new Error(message) : new UnlockDeclinedError();
    }
    const signer = new NDKPrivateKeySigner(nsec);
    if (signer.pubkey !== this.pubkey) throw new Error(t("保存した鍵が、このアカウントのものではありません"));
    return signer;
  }

  private async ask(): Promise<NDKPrivateKeySigner> {
    const generation = this.generation;
    let error: string | undefined;
    for (;;) {
      let password: string;
      try {
        password = await askPassword(this.pubkey, error);
      } catch (e) {
        this.declinedAt = Date.now();
        throw e;
      }
      // 待っているあいだにログアウトした（その結果は持たない）
      if (generation !== this.generation) throw new UnlockDeclinedError();
      let signer: NDKPrivateKeySigner;
      try {
        signer = NDKPrivateKeySigner.fromNcryptsec(this.ncryptsec!, password);
        if (signer.pubkey !== this.pubkey) throw new Error("mismatch");
      } catch {
        error = t("パスワードが違います");
        continue;
      }
      this.inner = signer;
      return signer;
    }
  }

  /**
   * 控えるために nsec を取り出す。手元に鍵があっても、画面に出すときは必ず本人を確かめる
   * （Mac 版は Touch ID、暗号化して保存した鍵はパスワード）。開いたままのパソコンで、ほかの人が写せないように。
   * 確かめる方法がないとき（Touch ID のない Mac・保存しない鍵）は、confirmUnverified で、確かめられないことを伝えて聞く
   */
  async exportNsec(confirmUnverified: () => Promise<boolean>): Promise<string> {
    this.declinedAt = 0;
    if (this.inKeychain) {
      // Touch ID を出せないとき：Touch ID を使ったことのある Mac ではアプリ本体が鍵を渡さない。
      // Touch ID のない Mac では、キーチェーンの守りだけで開くので、はっきり聞いてから出す
      const touchId = (await desktop()?.auth?.available().catch(() => false)) ?? false;
      if (!touchId && !(await confirmUnverified())) throw new UnlockDeclinedError();
      return (await this.readKeychain("export")).nsec;
    }
    if (this.ncryptsec) {
      const ncryptsec = this.ncryptsec;
      let error: string | undefined;
      for (;;) {
        const password = await askPassword(this.pubkey, error);
        try {
          const signer = NDKPrivateKeySigner.fromNcryptsec(ncryptsec, password);
          if (signer.pubkey !== this.pubkey) throw new Error("mismatch");
          this.inner ??= signer;
          return signer.nsec;
        } catch {
          error = t("パスワードが違います");
        }
      }
    }
    // 保存しない鍵（このタブの中だけ）：確かめるパスワードがない
    if (!(await confirmUnverified())) throw new UnlockDeclinedError();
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
    // Mac 版：保存するのは公開鍵だけ（鍵そのものはキーチェーンで守った保存先にある）
    if (this.inKeychain) return JSON.stringify({ type: DESKTOP_TYPE, payload: JSON.stringify({ pubkey: this.pubkey }) });
    if (!this.ncryptsec) return "";
    return JSON.stringify({ type: TYPE, payload: JSON.stringify({ pubkey: this.pubkey, ncryptsec: this.ncryptsec }) });
  }
  static async fromPayload(payload: string, ndk?: NDK): Promise<NDKBiometricKeySigner> {
    const parsed = JSON.parse(payload) as { type: string; payload: string };
    if (parsed.type === DESKTOP_TYPE) {
      const { pubkey } = JSON.parse(parsed.payload) as { pubkey: string };
      return new NDKBiometricKeySigner(pubkey, null, undefined, ndk, true);
    }
    if (parsed.type !== TYPE) throw new Error(`unexpected signer type ${parsed.type}`);
    const { pubkey, ncryptsec } = JSON.parse(parsed.payload) as { pubkey: string; ncryptsec: string };
    return new NDKBiometricKeySigner(pubkey, ncryptsec, undefined, ndk);
  }
}

registerSigner(TYPE, NDKBiometricKeySigner);
registerSigner(DESKTOP_TYPE, NDKBiometricKeySigner);
