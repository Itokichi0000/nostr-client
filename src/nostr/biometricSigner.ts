// アプリ内保存（ログイン方式3）の署名者。nsec は Keychain に「生体認証が必要」な項目として保存し、
// Face ID で取り出す（Android は Android Keystore で暗号化して保存し、指紋・顔の認証で取り出す）。
// 署名そのものは NDK の NDKPrivateKeySigner に任せる（自前の暗号処理はしない）。
// 取り出すのは、既定ではアプリを開いたときに 1 回だけ（設定の unlockOnce）。しばらく閉じていたら、また Face ID を求める
import NDK, {
  NDKPrivateKeySigner,
  NDKUser,
  registerSigner,
  type NDKEncryptionScheme,
  type NDKSigner,
  type NostrEvent,
} from "@nostr-dev-kit/ndk";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";

import { isAndroid } from "@/lib/deviceWords";
import { usePrefs } from "@/lib/prefs";
import { trackPrompt, UnlockDeclinedError } from "./keyUnlock";
import { t } from "@/i18n";

const TYPE = "sats-os-biometric";
const keyName = (pubkey: string) => `nsec.${pubkey}`;
/** 署名のたびに確かめるときも、1 回の操作（例: DM 送信＝封筒の署名＋暗号化）で何度も Face ID を出さないための猶予（使うたびに延びる） */
const UNLOCK_MS = 30_000;
/** 開いたときに 1 回だけのとき：これより長くアプリを閉じていたら、次に使うときにまた Face ID を求める */
const LOCK_AFTER_BACKGROUND_MS = 10 * 60_000;
/**
 * Face ID を断ったあと、続けて届く頼み（たまっていた DM の復号・リレーの認証など）でまた出さないための間。
 * 前は断っても 1 件ごとに Face ID が出て、DM が 40 通あれば 40 回出ていた
 */
const DECLINE_COOLDOWN_MS = 30_000;

/** 鍵を取り出したままの署名者（アプリを長く閉じていたら手放す） */
const unlockedSigners = new Set<NDKBiometricKeySigner>();
/**
 * 作った署名者（ログアウトで、Face ID を待っている最中のものも手放すため）。
 * 前は取り出し終わったものだけを手放していて、Face ID の画面が出ているあいだにログアウトすると、そのあとに鍵を持った
 */
const allSigners = new Set<NDKBiometricKeySigner>();
let backgroundAt: number | null = null;
AppState.addEventListener("change", (state) => {
  if (state === "background") backgroundAt = Date.now();
  else if (state === "active") {
    if (backgroundAt !== null && Date.now() - backgroundAt > LOCK_AFTER_BACKGROUND_MS) {
      for (const s of unlockedSigners) s.lock();
    }
    backgroundAt = null;
  }
});

export class NDKBiometricKeySigner implements NDKSigner {
  private unlocked?: { signer: NDKPrivateKeySigner; until: number };
  private readonly _user: NDKUser;
  private declinedAt = 0;
  /** lock() のたびに増やす。手放したあとに終わった Face ID の結果を持たないため */
  private generation = 0;

  constructor(
    readonly pubkey: string,
    ndk?: NDK,
  ) {
    this._user = new NDKUser({ pubkey });
    if (ndk) this._user.ndk = ndk;
    allSigners.add(this);
  }

  /** nsec を Keychain に保存して署名者を作る。保存時にも Face ID を求める（password は Web 版だけで使う） */
  static async save(nsec: string, ndk?: NDK, _opts: { password?: string } = {}): Promise<NDKBiometricKeySigner> {
    const inner = new NDKPrivateKeySigner(nsec.trim());
    const pubkey = inner.pubkey;
    if (!SecureStore.canUseBiometricAuthentication()) {
      throw new Error(
        isAndroid
          ? t("この端末で指紋・顔の認証が使えないため、秘密鍵を保存できません。Android の設定 →「セキュリティ」で指紋（または顔）を登録してください")
          : t("この iPhone で Face ID（またはパスコード）が使えないため、秘密鍵を保存できません。設定 →「Face ID とパスコード」を確かめてください"),
      );
    }
    try {
      await SecureStore.setItemAsync(keyName(pubkey), inner.privateKey, {
        requireAuthentication: true,
        authenticationPrompt: isAndroid ? t("秘密鍵をこの端末に保存します") : t("秘密鍵を Keychain に保存します"),
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    } catch {
      throw new Error(
        isAndroid
          ? t("秘密鍵をこの端末に保存できませんでした。指紋・顔の認証を最後まで済ませてから、もう一度お試しください")
          : t("秘密鍵を Keychain に保存できませんでした。Face ID を許可しているか（設定 → Noroshi → Face ID）を確かめて、もう一度お試しください"),
      );
    }
    const signer = new NDKBiometricKeySigner(pubkey, ndk);
    // 入れたばかりの鍵はすでに手元にあるので、続けての署名で Face ID を出さない
    signer.keepUnlocked(inner);
    return signer;
  }

  /** すでに手元にある鍵を、取り出したものとして持つ */
  private keepUnlocked(inner: NDKPrivateKeySigner) {
    this.unlocked = { signer: inner, until: Date.now() + UNLOCK_MS };
    unlockedSigners.add(this);
  }

  /** いま Face ID を出さずに署名できるか（鍵を取り出してある） */
  get ready(): boolean {
    return !!this.unlocked && (usePrefs.getState().unlockOnce || this.unlocked.until > Date.now());
  }

  /** 保存するかどうか（iPhone は Keychain にいつも保存する） */
  get persisted(): boolean {
    return true;
  }

  /** ログアウト時に Keychain から消す */
  static async forget(pubkey: string) {
    for (const s of [...allSigners])
      if (s.pubkey === pubkey) {
        s.lock();
        allSigners.delete(s);
      }
    await SecureStore.deleteItemAsync(keyName(pubkey)).catch(() => {});
  }

  private unlocking?: Promise<NDKPrivateKeySigner>;

  /** 取り出した鍵を手放す（次に使うときにまた Face ID を求める） */
  lock() {
    this.generation += 1;
    this.unlocked = undefined;
    this.unlocking = undefined;
    unlockedSigners.delete(this);
  }

  private async unlock(): Promise<NDKPrivateKeySigner> {
    const once = usePrefs.getState().unlockOnce;
    if (this.unlocked && (once || this.unlocked.until > Date.now())) {
      // 続けて使っている間（DM をまとめて復号するときなど）は、そのたびに Face ID を出さない
      this.unlocked.until = Date.now() + UNLOCK_MS;
      return this.unlocked.signer;
    }
    // 期限の切れた鍵は手元に残さない
    if (this.unlocked) {
      this.unlocked = undefined;
      unlockedSigners.delete(this);
    }
    if (Date.now() - this.declinedAt < DECLINE_COOLDOWN_MS) throw new UnlockDeclinedError();
    // 同時に何か所から頼まれても（DM の送信は 2 通を同時に包むなど）、Face ID は 1 回だけ出す
    if (this.unlocking) return this.unlocking;
    const job = this.readKey().finally(() => {
      if (this.unlocking === job) this.unlocking = undefined;
    });
    this.unlocking = job;
    return job;
  }

  private async readKey(): Promise<NDKPrivateKeySigner> {
    const generation = this.generation;
    let hex: string | null;
    try {
      hex = await trackPrompt(
        SecureStore.getItemAsync(keyName(this.pubkey), {
          requireAuthentication: true,
          authenticationPrompt: usePrefs.getState().unlockOnce
            ? t("Noroshi で署名できるようにします")
            : isAndroid
              ? t("署名のために本人確認をします")
              : t("署名のために Face ID で確認します"),
        }),
      );
    } catch {
      // Face ID を断った・失敗した（「User canceled the operation.」などの英語をそのまま出さない）
      this.declinedAt = Date.now();
      throw new UnlockDeclinedError();
    }
    // 待っているあいだにログアウト・手放した（その結果は持たない）
    if (generation !== this.generation) throw new UnlockDeclinedError();
    if (!hex) {
      // Android は指紋・顔の登録を変えると、Keystore の鍵が使えなくなり、保存した秘密鍵も読めなくなる
      throw new Error(
        isAndroid
          ? t("秘密鍵が見つかりません。指紋・顔の登録を変えると、保存した秘密鍵は読めなくなります。nsec でもう一度ログインしてください")
          : t("秘密鍵が見つかりません。もう一度ログインしてください"),
      );
    }
    const signer = new NDKPrivateKeySigner(hex);
    // 保存した鍵がこのアカウントのものか（別の鍵で署名して、違う人として投稿しないように）
    if (signer.pubkey !== this.pubkey) throw new Error(t("保存した鍵が、このアカウントのものではありません。もう一度ログインしてください"));
    this.unlocked = { signer, until: Date.now() + UNLOCK_MS };
    unlockedSigners.add(this);
    return signer;
  }

  /**
   * 控えるために nsec を取り出す。手元に鍵があっても、画面に出すときは必ず Face ID で確かめる
   * （confirmUnverified は Web 版・Mac 版で、本人を確かめる方法がないときに使う。iPhone・Android はいつも Face ID・指紋）
   */
  async exportNsec(_confirmUnverified: () => Promise<boolean>): Promise<string> {
    this.declinedAt = 0;
    return (await this.readKey()).nsec;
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
