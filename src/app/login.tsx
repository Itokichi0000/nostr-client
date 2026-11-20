import { NDKNip07Signer, NDKNip46Signer, NDKPrivateKeySigner, type NDKSigner } from "@nostr-dev-kit/ndk";
import { addOrUpdateStoredSession, storeActivePubkey, useNDKSessionLogin } from "@nostr-dev-kit/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/Button";
import { Icon, type IconName } from "@/components/icons/Icon";
import { CreateAccount, PasswordFields, passwordReady } from "@/components/login/CreateAccount";
import { LanguageSwitch } from "@/components/login/LanguageSwitch";
import { TermsGate } from "@/components/login/TermsGate";
import { SeedWordsInput } from "@/components/login/SeedWords";
import { OnboardingGuide } from "@/components/onboarding/Onboarding";
import { useOnboarding } from "@/lib/onboarding";
import { FeatureChips, StartButton, WelcomeHero } from "@/components/login/WelcomeHero";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { DEV_RELAY_URL, NIP46_RELAYS } from "@/config/relays";
import { scrollKeyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { isDesktop } from "@/lib/desktop";
import { isAndroid, signerAppName } from "@/lib/deviceWords";
import { openConnectUri, openUrl } from "@/lib/openUrl";
import { useTerms } from "@/lib/terms";
import { feedback } from "@/lib/feedback";
import { isHexKey } from "@/lib/format";
import { copySecret, SECRET_CLEAR_SEC } from "@/lib/secretClipboard";
import { resolvePubkey } from "@/nostr/actions";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { useAccount, useSwitchAccount } from "@/nostr/account";
import { NDKBiometricKeySigner } from "@/nostr/biometricSigner";
import { ndk } from "@/nostr/ndk";
import { sessionStorage } from "@/nostr/sessionStorage";
import { connectBunker, connectNip05, createNostrConnect, parseBunkerUri, untrack, waitNostrConnect } from "@/nostr/nip46";
import { withSignerTimeout } from "@/nostr/signers";
import { withAlpha } from "@/theme/themes";
import { t } from "@/i18n";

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
  // NIP-51 の一覧（検索のリレー・Blossom サーバー・人のリスト）と、プロフィールのバッジ（NIP-58 の新しい形と古い形）
  "sign_event:10007",
  "sign_event:10008",
  "sign_event:10063",
  "sign_event:30000",
  "sign_event:30008",
  // リレーへの認証（DM 用リレー）と、画像・のろしスタンプの置き場所（Blossom）への認証
  "sign_event:22242",
  "sign_event:24242",
  // 落書きの描き順（docs/doodle.md）
  "sign_event:2773",
  // グループチャット（Marmot）：鍵パッケージと、その中に入れる本人の証明
  "sign_event:450",
  "sign_event:30443",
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
  icon,
  color,
  title,
  body,
  open,
  onOpen,
  children,
  footer,
  onLayout,
}: {
  icon: IconName;
  /** アイコンの丸の色（方式ごとに見分けられるように） */
  color: string;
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
      className={`mx-[16px] my-[5px] gap-[10px] rounded-[22px] border-2 p-[14px] ${open ? "bg-panel" : "border-transparent bg-panel"}`}
      style={open ? { borderColor: withAlpha(color, 0.55) } : undefined}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={onOpen}
        hitSlop={8}
        className="flex-row items-center gap-[12px]"
      >
        <View className="h-[40px] w-[40px] items-center justify-center rounded-[14px]" style={{ backgroundColor: withAlpha(color, open ? 0.22 : 0.14) }}>
          <Icon name={icon} size={20} color={color} weight={2.4} />
        </View>
        <Txt round className="flex-1 text-[16px]">
          {title}
        </Txt>
        <View className="h-[26px] w-[26px] items-center justify-center rounded-full bg-chip">
          <Icon name={open ? "chevron-down" : "chevron-right"} size={15} tone="sub" />
        </View>
      </Pressable>
      <Txt tone="sub" className="text-[13px] leading-[20px]">
        {body}
      </Txt>
      {open ? children : null}
      {open ? footer : null}
    </View>
  );
}

/** ログインの方式の色（パステルの空に合わせた、やさしい色） */
const OPTION_COLORS = {
  extension: "#8b7cf6",
  remote: "#3fa2e0",
  local: "#f28c3a",
  create: "#ec6a9c",
  readonly: "#3fae78",
};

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
  const guide = !useOnboarding((s) => s.done) && !adding;
  const insets = useSafeAreaInsets();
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
  useEffect(
    () => () => {
      if (pendingSigner.current) untrack(pendingSigner.current);
    },
    [],
  );

  const cancelNostrConnect = () => {
    if (pendingSigner.current) untrack(pendingSigner.current);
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
    // 保存しない鍵・読み取り専用は空を書く（undefined だと NDK は前に保存した署名者をそのまま残す）
    await addOrUpdateStoredSession(sessionStorage, pubkey, signer ? signer.toPayload() : "");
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
      // 64 桁の 16 進数は受け付けない（秘密鍵の 16 進数かもしれない。公開鍵として使うと、秘密鍵をリレーに知らせてしまう）
      if (isHexKey(npub)) {
        throw new Error(t("64 文字の英数字（16 進数）は受け付けていません。秘密鍵の 16 進数かもしれないためです。npub1… か name@domain（NIP-05）で入力してください"));
      }
      const pubkey = await resolvePubkey(npub);
      if (!pubkey) throw new Error(t("npub を読み取れませんでした。npub1… の形で入力してください"));
      await finish(pubkey);
    });

  const loginBunker = () =>
    run(async () => {
      const text = bunker.trim();
      const info = parseBunkerUri(text);
      let signer: NDKNip46Signer;
      if (info) {
        signer = await connectBunker(ndk, info, PERMS, (url) => openUrl(url));
      } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
        // name@example.com（NIP-05 で署名アプリを探す）：書かれたリレーを確かめてから、bunker:// と同じ道でつなぐ
        // （承認のページは https のものだけ開く。nip46.ts の track が確かめる）
        signer = await connectNip05(ndk, text, PERMS, (url) => openUrl(url));
      } else if (/^bunker:\/\//i.test(text)) {
        throw new Error(t("bunker:// の接続文字列を読み取れませんでした。署名アプリの公開鍵（64 文字）と relay=wss://… が入っているか確かめてください"));
      } else {
        throw new Error(t("bunker:// から始まる接続文字列を貼り付けてください"));
      }
      await finish(signer);
      setBunker("");
    });

  /**
   * 署名アプリで承認されるまで待つ。待っている間もほかのログイン方法は使えるようにし（busy にしない）、
   * 「やめる」で取り消せる
   */
  const startNostrConnect = async () => {
    setError(null);
    if (pendingSigner.current) untrack(pendingSigner.current);
    const relays = usePrefs.getState().relayMode === "dev" ? [DEV_RELAY_URL] : NIP46_RELAYS;
    const signer = createNostrConnect(ndk, relays, { name: "Noroshi", perms: PERMS });
    pendingSigner.current = signer;
    setConnectUri(signer.nostrConnectUri ?? null);
    try {
      await waitNostrConnect(signer);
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
        throw new Error(t("ブラウザ拡張が見つかりません。nos2x や Alby などを入れてから、このページを開き直してください"));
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
          throw new Error(t("パスワードが違うか、ncryptsec が壊れています"));
        }
      } else if (!/^nsec1[02-9ac-hj-np-z]+$/.test(key)) {
        throw new Error(t("nsec1… の形で入力してください"));
      }
      if (withPassword && !passwordReady(keep, password, confirm)) throw new Error(t("保存に使うパスワードを確かめてください"));
      // 形は合っていても壊れた nsec（検査の数字が合わない）は、NDK がその文字列ごとエラーに入れて返すので、ここで言い換える
      try {
        new NDKPrivateKeySigner(key);
      } catch {
        throw new Error(t("nsec が正しくありません（写しまちがいがないか確かめてください）"));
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
            {t("接続中…")}
          </Txt>
        ) : null}
      </View>
    ) : null;

  return (
    <ScreenFrame>
      {/* はじめて開いたときは、ログインの前に使い方を 1 枚ずつ見せる */}
      {guide ? (
        <>
          <OnboardingGuide />
          {/* 使い方のガイドの上（「1 / 6」と「スキップ」のあいだ）に、言葉の切り替え */}
          <View pointerEvents="box-none" style={{ position: "absolute", top: insets.top + 6, left: 0, right: 0, alignItems: "center", zIndex: 60 }}>
            <LanguageSwitch />
          </View>
        </>
      ) : (
        <KeyboardAvoidingView className="flex-1" behavior={scrollKeyboardAvoidBehavior}>
          <Window
            title={adding ? t("アカウントを追加") : t("ログイン")}
            onClose={adding ? goBack : undefined}
          >
            <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive">
              {!adding ? (
                <View className="flex-row justify-end px-[16px] pt-[12px]">
                  <LanguageSwitch />
                </View>
              ) : null}
              <WelcomeHero
                title={adding ? t("アカウントを追加") : t("Noroshi へようこそ")}
                lead={
                  adding
                    ? t("ほかの Nostr のアカウントでログインするか、新しく作ってください。マイページや設定からいつでも切り替えられます。")
                    : t("のろしを上げて、だれかとつながろう。いま使っている Nostr のアカウントでログインするか、新しく作ってください。")
                }
              />
              {!adding ? (
                <View className="pt-[10px]">
                  <FeatureChips />
                </View>
              ) : null}
              {mode !== "create" && !gate ? (
                <View className="items-center gap-[8px] px-[24px] pb-[6px] pt-[16px]">
                  <StartButton label={t("はじめての方：アカウントを作る")} onPress={openCreate} />
                  <Txt tone="sub" className="text-[11.5px]">
                    {t("かんたん 3 ステップ・すぐに投稿できます")}
                  </Txt>
                </View>
              ) : null}
              {!gate ? (
                <View className="flex-row items-center gap-[10px] px-[28px] pb-[4px] pt-[14px]">
                  <View className="h-[1px] flex-1 bg-line" />
                  <Txt tone="sub" className="text-[11.5px]">
                    {t("アカウントを持っている方は")}
                  </Txt>
                  <View className="h-[1px] flex-1 bg-line" />
                </View>
              ) : null}

              {gate ? (
                <TermsGate />
              ) : (
                <>
                  {withExtension ? (
                    <Option
                      icon="globe"
                      color={OPTION_COLORS.extension}
                      title={t("ブラウザ拡張（推奨）")}
                      body={t("nos2x・Alby などの拡張機能（NIP-07）に署名を頼みます。このサイトは秘密鍵を持ちません。")}
                      open={mode === "extension"}
                      footer={statusFooter}
                      onOpen={() => (setMode("extension"), setError(null))}
                    >
                      <View className="flex-row">
                        <Button label={t("拡張機能でログイン")} variant="primary" disabled={busy} onPress={loginExtension} />
                      </View>
                    </Option>
                  ) : null}

                  <Option
                    icon="link"
                    color={OPTION_COLORS.remote}
                    title={withExtension ? t("リモート署名") : t("リモート署名（推奨）")}
                    body={t("{app} などの署名アプリとつなぎます。このアプリは秘密鍵を持たず、署名だけを返してもらいます。", { app: signerAppName })}
                    open={mode === "remote"}
                    footer={statusFooter}
                    onOpen={() => (setMode("remote"), setError(null))}
                  >
                    <Txt className="text-[13px] font-bold">{t("A. 署名アプリでこの接続を承認する（nostrconnect://）")}</Txt>
                    {connectUri ? (
                      <View className="gap-[6px]">
                        <Txt tone="sub" className="text-[11px]" numberOfLines={2} ellipsizeMode="middle" selectable>
                          {connectUri}
                        </Txt>
                        <View className="flex-row flex-wrap gap-[6px]">
                          <Button
                            label={t("署名アプリで開く")}
                            variant="primary"
                            onPress={() =>
                              void openConnectUri(connectUri).then((ok) => {
                                if (!ok) toast(t("署名アプリが見つかりませんでした。{app} などを入れるか、「コピー」して署名アプリに貼り付けてください", { app: signerAppName }), "error");
                              })
                            }
                          />
                          {/* 接続の合言葉（secret）が入っているので、しばらくしたらクリップボードから消す */}
                          <Button label={t("コピー")} onPress={() => copySecret(connectUri).then(() => toast(t("コピーしました。{n} 秒たつとクリップボードから消します", { n: SECRET_CLEAR_SEC })))} />
                          <Button label={t("やめる")} onPress={cancelNostrConnect} />
                        </View>
                        <Txt tone="sub" className="text-[11px] leading-[17px]">
                          {t("承認を待っています…")}
                          {"\n"}
                          {t("署名アプリで承認したらこの画面に戻ってください。進まないときは「やめる」で作り直すか、下の bunker:// を使ってください")}
                        </Txt>
                      </View>
                    ) : (
                      <View className="flex-row">
                        <Button label={t("接続を作る")} variant="primary" disabled={busy} onPress={startNostrConnect} />
                      </View>
                    )}
                    <Txt className="pt-[8px] text-[13px] font-bold">{t("B. 署名アプリの接続文字列を貼り付ける（bunker://）")}</Txt>
                    <TextField
                      value={bunker}
                      onChangeText={setBunker}
                      placeholder="bunker://…"
                      accessibilityLabel={t("bunker 接続文字列")}
                      // 接続文字列には合言葉（secret）が入る。キーボードに覚えさせず、自動入力の対象にもしない
                      textContentType="none"
                      autoComplete="off"
                      importantForAutofill="no"
                      keyboardType={isAndroid ? "visible-password" : "url"}
                      returnKeyType="go"
                      onSubmitEditing={loginBunker}
                    />
                    <View className="flex-row">
                      <Button label={t("接続")} variant="primary" disabled={busy || !bunker.trim()} onPress={loginBunker} />
                    </View>
                  </Option>

                  <Option
                    icon="key"
                    color={OPTION_COLORS.local}
                    title={onMac ? t("Mac に保存") : isWeb ? t("秘密鍵を入れる") : t("アプリ内保存")}
                    body={
                      onMac
                        ? t("nsec（またはパスワードで暗号化した ncryptsec）を Mac のキーチェーンで守って保存し、アプリを開いたあと最初に使うときに Touch ID で確認します。")
                        : isWeb
                          ? t("nsec（またはパスワードで暗号化した ncryptsec）を入れます。保存しなければこのタブの中だけで使い、保存するならパスワードで暗号化してこのブラウザに置きます。")
                          : isAndroid
                            ? t("nsec（またはパスワードで暗号化した ncryptsec）を端末の中の安全な場所に保存し、アプリを開いたあと最初に使うときに指紋・顔の認証で確認します。")
                            : t("nsec（またはパスワードで暗号化した ncryptsec）を iPhone の中の安全な場所（Keychain）に保存し、アプリを開いたあと最初に使うときに Face ID で確認します。")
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
                    {/* 12 語の言葉（NIP-06）から鍵を作って、上の欄に入れる */}
                    <SeedWordsInput onNsec={setNsec} />
                    {isNcryptsec ? (
                      <TextField
                        value={unlockWith}
                        onChangeText={setUnlockWith}
                        placeholder={t("ncryptsec のパスワード")}
                        accessibilityLabel={t("ncryptsec のパスワード")}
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
                        label={onMac ? t("キーチェーンに保存してログイン") : withPassword ? (keep ? t("暗号化して保存・ログイン") : t("保存せずにログイン")) : isAndroid ? t("端末に保存してログイン") : t("Keychain に保存してログイン")}
                        variant="primary"
                        disabled={busy || !nsec.trim() || (isNcryptsec && !unlockWith) || (withPassword && !passwordReady(keep, password, confirm))}
                        onPress={loginLocal}
                      />
                    </View>
                  </Option>

                  <Option
                    icon="user-plus"
                    color={OPTION_COLORS.create}
                    title={t("新しく作る")}
                    body={t("Nostr のアカウント（公開鍵 npub と秘密鍵 nsec）をこの場で作ります。作ったらすぐに投稿・DM ができます。")}
                    open={mode === "create"}
                    onOpen={openCreate}
                    onLayout={(e) => (createY.current = e.nativeEvent.layout.y)}
                  >
                    <CreateAccount busy={busy} run={run} onCreated={finish} />
                  </Option>

                  <Option
                    icon="eye"
                    color={OPTION_COLORS.readonly}
                    title={t("読み取り専用")}
                    body={t("npub を入れるだけで、タイムラインやプロフィールを見られます。投稿・DM・Zap はできません。")}
                    open={mode === "readonly"}
                    footer={statusFooter}
                    onOpen={() => (setMode("readonly"), setError(null))}
                  >
                    <TextField
                      value={npub}
                      onChangeText={setNpub}
                      placeholder="npub1…"
                      accessibilityLabel={t("npub または NIP-05")}
                      returnKeyType="go"
                      onSubmitEditing={loginReadonly}
                    />
                    <View className="flex-row">
                      <Button label={t("ログイン")} variant="primary" disabled={busy || !npub.trim()} onPress={loginReadonly} />
                    </View>
                  </Option>
                </>
              )}

              <View className="pb-[24px]" />
            </ScrollView>
          </Window>
        </KeyboardAvoidingView>
      )}
    </ScreenFrame>
  );
}
