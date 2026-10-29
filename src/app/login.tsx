import { NDKNip07Signer, NDKNip46Signer, NDKPrivateKeySigner, type NDKSigner } from "@nostr-dev-kit/ndk";
import { addOrUpdateStoredSession, storeActivePubkey, useNDKSessionLogin } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { CreateAccount, PasswordFields, passwordReady } from "@/components/login/CreateAccount";
import { TermsGate } from "@/components/login/TermsGate";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { NIP46_RELAY } from "@/config/relays";
import { scrollKeyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { isDesktop } from "@/lib/desktop";
import { isAndroid, signerAppName } from "@/lib/deviceWords";
import { openConnectUri, openUrl } from "@/lib/openUrl";
import { useTerms } from "@/lib/terms";
import { feedback } from "@/lib/feedback";
import { resolvePubkey } from "@/nostr/actions";
import { goBack } from "@/lib/nav";
import { useAccount, useSwitchAccount } from "@/nostr/account";
import { NDKBiometricKeySigner } from "@/nostr/biometricSigner";
import { ndk } from "@/nostr/ndk";
import { sessionStorage } from "@/nostr/sessionStorage";
import { withSignerTimeout } from "@/nostr/signers";

/** リモート署名で求める権限（NIP-46 perms） */
const PERMS = [
  "sign_event:0",
  "sign_event:1",
  "sign_event:3",
  "sign_event:5",
  "sign_event:6",
  "sign_event:7",
  "sign_event:13",
  "sign_event:16",
  "sign_event:1984",
  "sign_event:9734",
  "sign_event:10000",
  "sign_event:10001",
  "sign_event:10002",
  "sign_event:10003",
  "sign_event:10030",
  "sign_event:10050",
  // リレーへの認証（DM 用リレー）と、画像・のろしスタンプの置き場所（Blossom）への認証
  "sign_event:22242",
  "sign_event:24242",
  "nip44_encrypt",
  "nip44_decrypt",
  "nip04_encrypt",
  "nip04_decrypt",
].join(",");

type Mode = "extension" | "remote" | "local" | "create" | "readonly";

/** Web 版だけ、ブラウザ拡張（NIP-07）でのログインを出す */
const isWeb = Platform.OS === "web";
/** Mac 版（Electron）：ブラウザ拡張は使えない。秘密鍵はパスワードではなく Mac のキーチェーンで守って保存する */
const onMac = isDesktop();
const withExtension = isWeb && !onMac;
/** 秘密鍵をパスワードで暗号化して保存する（ブラウザの Web 版だけ） */
const withPassword = isWeb && !onMac;

function hasExtension(): boolean {
  return typeof window !== "undefined" && !!window.nostr;
}

function Option({
  no,
  title,
  body,
  open,
  onOpen,
  children,
  footer,
  onLayout,
}: {
  no: string;
  title: string;
  body: string;
  open: boolean;
  onOpen: () => void;
  children?: ReactNode;
  /** 開いているときだけ、中身の下に出すもの（接続中・うまくいかなかった理由） */
  footer?: ReactNode;
  onLayout?: (e: LayoutChangeEvent) => void;
}) {
  return (
    <View
      onLayout={onLayout}
      className={`mx-[16px] my-[6px] gap-[10px] rounded-[18px] border p-[14px] ${open ? "border-accent bg-soft" : "border-line bg-panel"}`}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={onOpen}
        hitSlop={8}
        className="flex-row items-center gap-[10px]"
      >
        <View className={`h-[26px] w-[26px] items-center justify-center rounded-full ${open ? "bg-accent" : "bg-chip"}`}>
          <Txt round tone={open ? "panel" : "sub"} className="text-[12px]">
            {Number(no)}
          </Txt>
        </View>
        <Txt round className="flex-1 text-[16px]">
          {title}
        </Txt>
        <Icon name={open ? "chevron-down" : "chevron-right"} size={18} tone="sub" />
      </Pressable>
      <Txt tone="sub" className="text-[13px] leading-[20px]">
        {body}
      </Txt>
      {open ? children : null}
      {open ? footer : null}
    </View>
  );
}

function ErrorText({ children }: { children: string | null }) {
  if (!children) return null;
  return (
    <Txt tone="hot" className="text-[12px]" accessibilityLiveRegion="polite">
      {children}
    </Txt>
  );
}

export default function LoginScreen() {
  const login = useNDKSessionLogin();
  const switchAccount = useSwitchAccount();
  // ログイン済みで開いたときは「アカウントを追加」（設定・Me から）
  const [adding] = useState(() => !!useAccount.getState().pubkey);
  // はじめてのときは、ログインの方法より先に利用規約への同意を求める（アカウントを追加するときは済んでいる）
  const gate = !useTerms((s) => s.accepted) && !adding;
  const [mode, setMode] = useState<Mode>(withExtension ? "extension" : "remote");
  const scroll = useRef<ScrollView>(null);
  const createY = useRef(0);
  // 「アカウントを作る」を押したら、開いた「新しく作る」が見えるところまで送る（画面の下の方にあって気づかなかった）
  const openCreate = () => {
    setMode("create");
    setError(null);
    setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, createY.current - 12), animated: true }), 80);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [npub, setNpub] = useState("");
  const [bunker, setBunker] = useState("");
  const [nsec, setNsec] = useState("");
  // Web 版：入れた鍵をこのブラウザに保存するか（パスワードで暗号化する）
  const [keep, setKeep] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // パスワードで暗号化した鍵（NIP-49 ncryptsec1…）を入れたとき、それを開くパスワード
  const [unlockWith, setUnlockWith] = useState("");
  const isNcryptsec = /^ncryptsec1/.test(nsec.trim());
  const [connectUri, setConnectUri] = useState<string | null>(null);
  // 接続できる前の（承認待ちの）リモート署名。ログインできたら null にする
  // （画面を閉じるときに止めるのはこれだけ。つながった署名者を止めると、署名の返事を受け取れなくなる）
  const pendingSigner = useRef<NDKNip46Signer | null>(null);

  // 画面を離れたら、承認待ちのまま終わったリモート署名を止める
  useEffect(() => () => pendingSigner.current?.stop(), []);

  const cancelNostrConnect = () => {
    pendingSigner.current?.stop();
    pendingSigner.current = null;
    setConnectUri(null);
  };

  const finish = async (signerOrPubkey: NDKSigner | string) => {
    const signer = typeof signerOrPubkey === "string" ? null : signerOrPubkey;
    const pubkey = signer
      ? await login(signer, true)
      : (await login(ndk.getUser({ pubkey: signerOrPubkey as string }), true), signerOrPubkey as string);
    // 次に開いたときも同じログインで使えるよう、ここで保存する（NDK の自動保存は、同じ人で
    // ログインし直したときや、読み取り専用から署名方式に変えたときに保存しないことがある）
    await addOrUpdateStoredSession(sessionStorage, pubkey, signer?.toPayload() || undefined);
    storeActivePubkey(sessionStorage, pubkey);
    feedback.sent();
    switchAccount(pubkey);
    if (adding) goBack();
  };

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      feedback.error();
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const loginReadonly = () =>
    run(async () => {
      const pubkey = await resolvePubkey(npub);
      if (!pubkey) throw new Error("npub を読み取れませんでした。npub1… の形で入力してください");
      await finish(pubkey);
    });

  const loginBunker = () =>
    run(async () => {
      if (!/^bunker:\/\//.test(bunker.trim()) && !bunker.includes("@")) {
        throw new Error("bunker:// から始まる接続文字列を貼り付けてください");
      }
      pendingSigner.current?.stop();
      const signer = NDKNip46Signer.bunker(ndk, bunker.trim());
      pendingSigner.current = signer;
      signer.on("authUrl", (url: string) => openUrl(url));
      try {
        await withSignerTimeout(signer.blockUntilReady(), 120_000);
      } catch (e) {
        signer.stop();
        pendingSigner.current = null;
        throw e;
      }
      pendingSigner.current = null;
      await finish(signer);
      setBunker("");
    });

  /**
   * 署名アプリで承認されるまで待つ。待っている間もほかのログイン方法は使えるようにし（busy にしない）、
   * 「やめる」で取り消せる
   */
  const startNostrConnect = async () => {
    setError(null);
    pendingSigner.current?.stop();
    const signer = NDKNip46Signer.nostrconnect(ndk, NIP46_RELAY, undefined, {
      name: "Noroshi",
      perms: PERMS,
    });
    pendingSigner.current = signer;
    setConnectUri(signer.nostrConnectUri ?? null);
    try {
      await signer.blockUntilReady();
      if (pendingSigner.current !== signer) return; // やめた・作り直した
      pendingSigner.current = null;
      setBusy(true);
      await finish(signer);
    } catch (e) {
      if (pendingSigner.current !== signer) return;
      feedback.error();
      setError(e instanceof Error ? e.message : String(e));
      cancelNostrConnect();
    } finally {
      setBusy(false);
    }
  };

  const loginExtension = () =>
    run(async () => {
      if (!hasExtension()) {
        throw new Error("ブラウザ拡張が見つかりません。nos2x や Alby などを入れてから、このページを開き直してください");
      }
      const signer = new NDKNip07Signer(4000, ndk);
      // 拡張の画面で許可されるまで待つ
      await withSignerTimeout(signer.blockUntilReady(), 120_000);
      await finish(signer);
    });

  const loginLocal = () =>
    run(async () => {
      let key = nsec.trim();
      if (isNcryptsec) {
        try {
          key = NDKPrivateKeySigner.fromNcryptsec(key, unlockWith).nsec;
        } catch {
          throw new Error("パスワードが違うか、ncryptsec が壊れています");
        }
      } else if (!/^nsec1[02-9ac-hj-np-z]+$/.test(key)) {
        throw new Error("nsec1… の形で入力してください");
      }
      if (withPassword && !passwordReady(keep, password, confirm)) throw new Error("保存に使うパスワードを確かめてください");
      // 形は合っていても壊れた nsec（検査の数字が合わない）は、NDK がその文字列ごとエラーに入れて返すので、ここで言い換える
      try {
        new NDKPrivateKeySigner(key);
      } catch {
        throw new Error("nsec が正しくありません（写しまちがいがないか確かめてください）");
      }
      const signer = await NDKBiometricKeySigner.save(key, ndk, { password: withPassword && keep ? password : undefined });
      setNsec("");
      setUnlockWith("");
      setPassword("");
      setConfirm("");
      await finish(signer);
    });

  // 押したボタンのすぐ下に出す（画面のいちばん下に出しても気づかない）
  const statusFooter =
    error || busy ? (
      <View className="gap-[4px]">
        <ErrorText>{error}</ErrorText>
        {busy ? (
          <Txt tone="sub" className="text-[12px]">
            接続中…
          </Txt>
        ) : null}
      </View>
    ) : null;

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={scrollKeyboardAvoidBehavior}>
        <Window
          title={adding ? "アカウントを追加" : "ログイン"}
          onClose={adding ? goBack : undefined}
        >
          <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive">
            <View className="items-center gap-[8px] px-[24px] pb-[14px] pt-[22px]">
              <View className="h-[64px] w-[64px] items-center justify-center rounded-full bg-soft">
                <Icon name="flame" size={36} tone="accent" />
              </View>
              <Txt round accessibilityRole="header" className="text-[26px]">
                {adding ? "アカウントを追加" : "Noroshi へようこそ"}
              </Txt>
              <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
                いま使っている Nostr のアカウントでログインするか、新しく作ってください。{adding ? "ログインしたアカウントは、マイページや設定からいつでも切り替えられます。" : ""}
              </Txt>
              {mode !== "create" && !gate ? (
                <View className="flex-row pt-[6px]">
                  <Button icon="user-plus" label="はじめての方：アカウントを作る" variant="accent" onPress={openCreate} />
                </View>
              ) : null}
            </View>

            {gate ? (
              <TermsGate />
            ) : (
              <>
                {withExtension ? (
                  <Option
                    no="01"
                    title="ブラウザ拡張（推奨）"
                    body="nos2x・Alby などの拡張機能（NIP-07）に署名を頼みます。このサイトは秘密鍵を持ちません。"
                    open={mode === "extension"}
                    footer={statusFooter}
                    onOpen={() => (setMode("extension"), setError(null))}
                  >
                    <View className="flex-row">
                      <Button label="拡張機能でログイン" variant="primary" disabled={busy} onPress={loginExtension} />
                    </View>
                  </Option>
                ) : null}

                <Option
                  no={withExtension ? "02" : "01"}
                  title={withExtension ? "リモート署名" : "リモート署名（推奨）"}
                  body={`${signerAppName} などの署名アプリとつなぎます。このアプリは秘密鍵を持たず、署名だけを返してもらいます。`}
                  open={mode === "remote"}
                  footer={statusFooter}
                  onOpen={() => (setMode("remote"), setError(null))}
                >
                  <Txt className="text-[13px] font-bold">A. 署名アプリでこの接続を承認する（nostrconnect://）</Txt>
                  {connectUri ? (
                    <View className="gap-[6px]">
                      <Txt tone="sub" className="text-[11px]" numberOfLines={2} ellipsizeMode="middle" selectable>
                        {connectUri}
                      </Txt>
                      <View className="flex-row flex-wrap gap-[6px]">
                        <Button
                          label="署名アプリで開く"
                          variant="primary"
                          onPress={() =>
                            void openConnectUri(connectUri).then((ok) => {
                              if (!ok) toast(`署名アプリが見つかりませんでした。${signerAppName} などを入れるか、「コピー」して署名アプリに貼り付けてください`, "error");
                            })
                          }
                        />
                        <Button label="コピー" onPress={() => Clipboard.setStringAsync(connectUri).then(() => toast("コピーしました"))} />
                        <Button label="やめる" onPress={cancelNostrConnect} />
                      </View>
                      <Txt tone="sub" className="text-[11px] leading-[17px]">
                        承認を待っています…{"\n"}署名アプリで承認したらこの画面に戻ってください。進まないときは「やめる」で作り直すか、下の bunker:// を使ってください
                      </Txt>
                    </View>
                  ) : (
                    <View className="flex-row">
                      <Button label="接続を作る" variant="primary" disabled={busy} onPress={startNostrConnect} />
                    </View>
                  )}
                  <Txt className="pt-[8px] text-[13px] font-bold">B. 署名アプリの接続文字列を貼り付ける（bunker://）</Txt>
                  <TextField
                    value={bunker}
                    onChangeText={setBunker}
                    placeholder="bunker://…"
                    accessibilityLabel="bunker 接続文字列"
                    returnKeyType="go"
                    onSubmitEditing={loginBunker}
                  />
                  <View className="flex-row">
                    <Button label="接続" variant="primary" disabled={busy || !bunker.trim()} onPress={loginBunker} />
                  </View>
                </Option>

                <Option
                  no={withExtension ? "03" : "02"}
                  title={onMac ? "Mac に保存" : isWeb ? "秘密鍵を入れる" : "アプリ内保存"}
                  body={
                    onMac
                      ? "nsec（またはパスワードで暗号化した ncryptsec）を Mac のキーチェーンで守って保存し、アプリを開いたあと最初に使うときに Touch ID で確認します。"
                      : isWeb
                        ? "nsec（またはパスワードで暗号化した ncryptsec）を入れます。保存しなければこのタブの中だけで使い、保存するならパスワードで暗号化してこのブラウザに置きます。"
                        : isAndroid
                          ? "nsec（またはパスワードで暗号化した ncryptsec）を端末の安全な保存場所（Android Keystore）に保存し、署名のたびに指紋・顔の認証で確認します。"
                          : "nsec（またはパスワードで暗号化した ncryptsec）を iPhone の Keychain に保存し、署名のたびに Face ID で確認します。"
                  }
                  open={mode === "local"}
                  footer={statusFooter}
                  onOpen={() => (setMode("local"), setError(null))}
                >
                  <TextField
                    value={nsec}
                    onChangeText={setNsec}
                    placeholder="nsec1… / ncryptsec1…"
                    accessibilityLabel="nsec"
                    secureTextEntry
                    // パスワードの自動入力・保存の対象にしない（秘密鍵を iCloud キーチェーンなどに覚えさせない）
                    textContentType="none"
                    autoComplete="off"
                    importantForAutofill="no"
                    returnKeyType="go"
                    onSubmitEditing={loginLocal}
                  />
                  {isNcryptsec ? (
                    <TextField
                      value={unlockWith}
                      onChangeText={setUnlockWith}
                      placeholder="ncryptsec のパスワード"
                      accessibilityLabel="ncryptsec のパスワード"
                      secureTextEntry
                      textContentType="none"
                      autoComplete="off"
                      importantForAutofill="no"
                    />
                  ) : null}
                  {withPassword ? (
                    <PasswordFields password={password} setPassword={setPassword} confirm={confirm} setConfirm={setConfirm} keep={keep} setKeep={setKeep} />
                  ) : null}
                  <View className="flex-row">
                    <Button
                      label={onMac ? "キーチェーンに保存してログイン" : withPassword ? (keep ? "暗号化して保存・ログイン" : "保存せずにログイン") : isAndroid ? "端末に保存してログイン" : "Keychain に保存してログイン"}
                      variant="primary"
                      disabled={busy || !nsec.trim() || (isNcryptsec && !unlockWith) || (withPassword && !passwordReady(keep, password, confirm))}
                      onPress={loginLocal}
                    />
                  </View>
                </Option>

                <Option
                  no={withExtension ? "04" : "03"}
                  title="新しく作る"
                  body="Nostr のアカウント（公開鍵 npub と秘密鍵 nsec）をこの場で作ります。作ったらすぐに投稿・DM ができます。"
                  open={mode === "create"}
                  onOpen={openCreate}
                  onLayout={(e) => (createY.current = e.nativeEvent.layout.y)}
                >
                  <CreateAccount busy={busy} run={run} onCreated={finish} />
                </Option>

                <Option
                  no={withExtension ? "05" : "04"}
                  title="読み取り専用"
                  body="npub を入れるだけで、タイムラインやプロフィールを見られます。投稿・DM・Zap はできません。"
                  open={mode === "readonly"}
                  footer={statusFooter}
                  onOpen={() => (setMode("readonly"), setError(null))}
                >
                  <TextField
                    value={npub}
                    onChangeText={setNpub}
                    placeholder="npub1…"
                    accessibilityLabel="npub または NIP-05"
                    returnKeyType="go"
                    onSubmitEditing={loginReadonly}
                  />
                  <View className="flex-row">
                    <Button label="ログイン" variant="primary" disabled={busy || !npub.trim()} onPress={loginReadonly} />
                  </View>
                </Option>
              </>
            )}

            <View className="pb-[24px]" />
          </ScrollView>
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
