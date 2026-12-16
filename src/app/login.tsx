import { NDKNip07Signer, NDKNip46Signer, NDKPrivateKeySigner, nip19, type NDKSigner } from "@nostr-dev-kit/ndk";
import { addOrUpdateStoredSession, storeActivePubkey, useNDKSessionLogin } from "@nostr-dev-kit/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";

import { Button } from "@/components/Button";
import { Icon, type IconName } from "@/components/icons/Icon";
import { CreateAccount, MIN_PASSWORD, PasswordFields } from "@/components/login/CreateAccount";
import { ErrorText } from "@/components/login/ErrorText";
import { LanguageSwitch } from "@/components/login/LanguageSwitch";
import { TermsGate } from "@/components/login/TermsGate";
import { SeedWordsInput } from "@/components/login/SeedWords";
import { OnboardingGuide } from "@/components/onboarding/Onboarding";
import { useOnboarding } from "@/lib/onboarding";
import { FeatureLine, StartButton, WelcomeHero } from "@/components/login/WelcomeHero";
import { RowPress } from "@/components/motion";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { DEV_RELAY_URL, NIP46_RELAYS } from "@/config/relays";
import { scrollKeyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { isDesktop } from "@/lib/desktop";
import { isAndroid, signerAppName } from "@/lib/deviceWords";
import { savedNcryptsecs } from "@/lib/ncryptsecBackup";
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
import { listNip55Signers, loginWithNip55, nip55Available } from "@/nostr/nip55";
import { withSignerTimeout } from "@/nostr/signers";
import { withAlpha } from "@/theme/themes";
import { parseUrl } from "@/lib/urlParts";
import { t } from "@/i18n";

/**
 * 署名アプリが「ブラウザで承認して」（auth_url）と言ってきたとき。勝手には開かず、どこのページかを見せて、押してから開く
 * （接続先の署名アプリが偽物なら、承認のふりをしたページに連れていかれるので。https だけなのは nip46.ts の track が確かめる）
 */
function askAuthUrl(url: string) {
  // 読めなければ URL のまま見せる（new URL は iPhone・Android で http(s) 以外のホスト名を読めない）
  const parts = parseUrl(url);
  const host = parts ? `${parts.hostname}${parts.port ? `:${parts.port}` : ""}` : url;
  toast(t("署名アプリが、{host} での承認を求めています", { host }), "ok", {
    action: { label: t("承認のページを開く"), onPress: () => void openUrl(url) },
    ms: 30_000,
  });
}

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
  // 通知サーバーへの端末の登録・登録を消すとき（NIP-98）、声の部屋に入るとき
  "sign_event:27235",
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

type Mode = "extension" | "signerApp" | "remote" | "local" | "create" | "readonly";

/** Android の新しいビルドだけ、この端末の署名アプリ（NIP-55。Amber など）でのログインを出す */
const withNip55 = nip55Available();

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
  badge,
  summary,
  body,
  open,
  onOpen,
  children,
  footer,
}: {
  icon: IconName;
  /** アイコンの丸の色（方式ごとに見分けられるように） */
  color: string;
  title: string;
  /** 見出しのとなりの小さな札（「推奨」） */
  badge?: string;
  /** 閉じているあいだに出す、1 行のひとこと（長い説明は開いたときだけ） */
  summary: string;
  body: string;
  open: boolean;
  onOpen: () => void;
  children?: ReactNode;
  /** 開いているときだけ、中身の下に出すもの（接続中・うまくいかなかった理由） */
  footer?: ReactNode;
}) {
  return (
    <View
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
        <View className="flex-1 flex-row items-center gap-[8px]">
          <Txt round className="shrink text-[16px]">
            {title}
          </Txt>
          {badge ? (
            <View className="rounded-full px-[8px] py-[2px]" style={{ backgroundColor: withAlpha(color, 0.16) }}>
              <Txt round className="text-[11px]" style={{ color }} maxFontSizeMultiplier={1.2}>
                {badge}
              </Txt>
            </View>
          ) : null}
        </View>
        <View className="h-[26px] w-[26px] items-center justify-center rounded-full bg-chip">
          <Icon name={open ? "chevron-down" : "chevron-right"} size={15} tone="sub" />
        </View>
      </Pressable>
      {open ? (
        <Txt tone="sub" className="text-[13px] leading-[20px]">
          {body}
        </Txt>
      ) : (
        <Txt tone="sub" className="text-[13px] leading-[20px]" numberOfLines={1}>
          {summary}
        </Txt>
      )}
      {open ? children : null}
      {open ? footer : null}
    </View>
  );
}

/** ログインの方式の色（パステルの空に合わせた、やさしい色） */
const OPTION_COLORS = {
  extension: "#8b7cf6",
  signerApp: "#2bb3a3",
  remote: "#3fa2e0",
  local: "#f28c3a",
  create: "#ec6a9c",
  readonly: "#3fae78",
};

export default function LoginScreen() {
  const login = useNDKSessionLogin();
  const switchAccount = useSwitchAccount();
  // ログイン済みで開いたときは「アカウントを追加」（設定・Me から）
  const [adding] = useState(() => !!useAccount.getState().pubkey);
  // はじめてのときは、ログインの方法より先に利用規約への同意を求める（アカウントを追加するときは済んでいる）
  const gate = !useTerms((s) => s.accepted) && !adding;
  const guide = !useOnboarding((s) => s.done) && !adding;
  // ブラウザ拡張があるか。拡張は window.nostr をあとから差し込むことがあるので、開いて少しあとにも見る
  const [ext, setExt] = useState(hasExtension);
  useEffect(() => {
    if (!withExtension || ext) return;
    const timers = [500, 1500].map((ms) => setTimeout(() => hasExtension() && setExt(true), ms));
    return () => timers.forEach(clearTimeout);
  }, [ext]);
  // 本人が方式を押すまでは、使えるものを開いておく（拡張があれば拡張、なければリモート署名）。押したあとは変えない
  const [picked, setPicked] = useState<Mode | null>(null);
  const mode: Mode = picked ?? (withExtension && ext ? "extension" : withNip55 ? "signerApp" : "remote");
  // この端末に入っている署名アプリ（開くたびに見る。Amber を入れて戻ってきたときにも合うように）
  const nip55Signers = withNip55 ? listNip55Signers() : [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openMode = (m: Mode) => {
    setPicked(m);
    setError(null);
  };
  const scroll = useRef<ScrollView>(null);
  const createY = useRef<number | null>(null);
  const wantScroll = useRef(false);
  // 「新しく作る」は、一度開いたら画面を離れるまで置いたままにする
  // （ほかの方式を見て戻ったときに、控えている途中の鍵が黙って別の鍵に変わらないように。鍵はメモリの中だけで、端末には書かない）
  const [createStarted, setCreateStarted] = useState(false);
  // はじめての人に、ログインの方式（5 つ）を最初から並べない。「作る」と「持っている」の 2 択にして、
  // 持っている人が押したときに方式を出す（アカウントを追加するとき・ブラウザ拡張が入っているときは、はじめから出す）
  const [showMethods, setShowMethods] = useState(false);
  const methodsOpen = adding || showMethods || (withExtension && ext);
  const creating = mode === "create";
  const scrollToCreate = () => {
    if (!wantScroll.current || createY.current === null) return;
    wantScroll.current = false;
    scroll.current?.scrollTo({ y: Math.max(0, createY.current - 12), animated: true });
  };
  // 「アカウントを作る」を押したら、同じ場所に「新しく作る」のカードを開き、名前の欄が見えるところまで送る
  const openCreate = () => {
    setCreateStarted(true);
    openMode("create");
    wantScroll.current = true;
    setTimeout(scrollToCreate, 120);
  };
  const onCreateLayout = (e: LayoutChangeEvent) => {
    // 隠しているあいだ（高さ 0）の位置は覚えない
    if (e.nativeEvent.layout.height <= 0) return;
    createY.current = e.nativeEvent.layout.y;
    scrollToCreate();
  };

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
  // このブラウザに置いた、パスワードで暗号化した鍵の写し（ログインの記録が開けなくなったときに使う。lib/ncryptsecBackup.ts）
  const [backups] = useState(() => (withPassword ? savedNcryptsecs() : []));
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
      // 押せないボタンにせず、押したら足りないものを知らせる
      if (!npub.trim()) throw new Error(t("npub を入れてください"));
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
      if (!text) throw new Error(t("接続文字列（bunker://…）を貼り付けてください"));
      const info = parseBunkerUri(text);
      let signer: NDKNip46Signer;
      if (info) {
        signer = await connectBunker(ndk, info, PERMS, askAuthUrl);
      } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
        // name@example.com（NIP-05 で署名アプリを探す）：書かれたリレーを確かめてから、bunker:// と同じ道でつなぐ
        // （承認のページは https のものだけ開く。nip46.ts の track が確かめる）
        signer = await connectNip05(ndk, text, PERMS, askAuthUrl);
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

  const loginSignerApp = () =>
    run(async () => {
      // 署名アプリの画面で本人が承認するまで待つ（断ったら「拒否されました」）
      const signer = await withSignerTimeout(loginWithNip55(PERMS, ndk), 120_000);
      await finish(signer);
    });

  const loginLocal = () =>
    run(async () => {
      let key = nsec.trim();
      if (!key) throw new Error(t("nsec を入れてください"));
      if (isNcryptsec) {
        if (!unlockWith) throw new Error(t("ncryptsec のパスワードを入れてください"));
        try {
          key = NDKPrivateKeySigner.fromNcryptsec(key, unlockWith).nsec;
        } catch {
          throw new Error(t("パスワードが違うか、ncryptsec が壊れています"));
        }
      } else if (!/^nsec1[02-9ac-hj-np-z]+$/.test(key)) {
        throw new Error(t("nsec1… の形で入力してください"));
      }
      if (withPassword && keep && password.length < MIN_PASSWORD) throw new Error(t("パスワードは {n} 文字以上にしてください", { n: MIN_PASSWORD }));
      if (withPassword && keep && password !== confirm) throw new Error(t("2 つのパスワードが合っていません"));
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
        // 使い方のガイドの上（「1 / 6」と「スキップ」のあいだ）に、言葉の切り替え
        <OnboardingGuide top={<LanguageSwitch />} />
      ) : (
        <KeyboardAvoidingView className="flex-1" behavior={scrollKeyboardAvoidBehavior}>
          <Window
            title={adding ? t("アカウントを追加") : gate ? t("はじめに") : t("ログイン")}
            onClose={adding ? goBack : undefined}
          >
            <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive">
              {!adding ? (
                <View className="flex-row justify-end px-[16px] pt-[12px]">
                  <LanguageSwitch />
                </View>
              ) : null}
              <WelcomeHero
                // 利用規約への同意のあいだは絵を小さくして、同意のカードが下に押されないように
                compact={gate}
                leadOnly={adding}
                title={adding ? t("アカウントを追加") : t("Noroshi へようこそ")}
                lead={
                  adding
                    ? t("ほかの Nostr のアカウントでログインするか、新しく作ってください。マイページや設定からいつでも切り替えられます。")
                    : gate
                      ? // まだ方式を選べないので、ログインの案内は同意のあとに
                        t("のろしを上げて、だれかとつながろう。")
                      : t("のろしを上げて、だれかとつながろう。いま使っている Nostr のアカウントでログインするか、新しく作ってください。")
                }
              />
              {!adding && !gate ? (
                <View className="pt-[10px]">
                  <FeatureLine />
                </View>
              ) : null}
              {/* 新しく作る：「アカウントを作る」のボタンと同じ場所に開く。閉じても中身（作りかけの鍵・名前）は置いたまま隠す */}
              {createStarted && !gate ? (
                <View
                  onLayout={onCreateLayout}
                  className="mx-[16px] mt-[16px] gap-[10px] rounded-[22px] border-2 bg-panel p-[14px]"
                  style={[{ borderColor: withAlpha(OPTION_COLORS.create, 0.55) }, creating ? null : { display: "none" }]}
                >
                  <View className="flex-row items-center gap-[12px]">
                    <View className="h-[40px] w-[40px] items-center justify-center rounded-[14px]" style={{ backgroundColor: withAlpha(OPTION_COLORS.create, 0.22) }}>
                      <Icon name="user-plus" size={20} color={OPTION_COLORS.create} weight={2.4} />
                    </View>
                    <Txt round accessibilityRole="header" className="flex-1 text-[16px]">
                      {t("新しく作る")}
                    </Txt>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("「新しく作る」を閉じる")}
                      hitSlop={8}
                      onPress={() => openMode(withExtension && ext ? "extension" : withNip55 ? "signerApp" : "remote")}
                      className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip"
                    >
                      <Icon name="close" size={15} tone="sub" />
                    </Pressable>
                  </View>
                  <Txt tone="sub" className="text-[13px] leading-[20px]">
                    {t("アカウントをこの場で作ります。作ったらすぐに投稿・DM ができます。")}
                  </Txt>
                  <CreateAccount busy={busy} run={run} onCreated={finish} active={creating} />
                </View>
              ) : null}
              {!creating && !gate && !adding ? (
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
              ) : !methodsOpen ? (
                <View className="items-center gap-[8px] px-[24px] pb-[6px] pt-[10px]">
                  <Button
                    size="lg"
                    icon="key"
                    label={t("Nostr のアカウントでログイン")}
                    onPress={() => {
                      feedback.tap();
                      setShowMethods(true);
                    }}
                  />
                  <Txt tone="sub" className="text-center text-[11.5px] leading-[17px]">
                    {t("ほかの Nostr のアプリで使っているアカウントがあれば、こちらから")}
                  </Txt>
                </View>
              ) : (
                <>
                  {withExtension ? (
                    <Option
                      icon="globe"
                      color={OPTION_COLORS.extension}
                      title={t("ブラウザ拡張")}
                      // 拡張が入っているときだけ勧める（入っていない人には、いちばん上の入り口が必ず失敗する）
                      badge={ext ? t("推奨") : undefined}
                      summary={t("nos2x・Alby などの拡張機能でログイン")}
                      body={t("nos2x・Alby などの拡張機能に署名を頼みます。このサイトは秘密鍵を持ちません。")}
                      open={mode === "extension"}
                      footer={statusFooter}
                      onOpen={() => openMode("extension")}
                    >
                      {!ext ? (
                        <Txt className="text-[12.5px] leading-[19px]">
                          {t("このブラウザには拡張機能が見つかりません。拡張機能（nos2x・Alby など）を入れてから、このページを開き直してください")}
                        </Txt>
                      ) : null}
                      <View className="flex-row">
                        <Button label={t("拡張機能でログイン")} variant="primary" disabled={busy} onPress={loginExtension} />
                      </View>
                    </Option>
                  ) : null}

                  {withNip55 ? (
                    <Option
                      icon="lock"
                      color={OPTION_COLORS.signerApp}
                      title={t("この端末の署名アプリ")}
                      badge={nip55Signers.length > 0 ? t("推奨") : undefined}
                      summary={t("Amber などの署名アプリでログイン（NIP-55）")}
                      body={t("この Android に入っている署名アプリ（Amber など）に署名を頼みます。このアプリは秘密鍵を持ちません。署名アプリで「いつも許可」にすると、そのたびに画面が出なくなります。")}
                      open={mode === "signerApp"}
                      footer={statusFooter}
                      onOpen={() => openMode("signerApp")}
                    >
                      {nip55Signers.length === 0 ? (
                        <Txt className="text-[12.5px] leading-[19px]">
                          {t("この端末には署名アプリが見つかりません。Amber などを入れてから、この画面を開き直してください。入れない場合は、下のリモート署名か秘密鍵でログインできます。")}
                        </Txt>
                      ) : (
                        <Txt tone="sub" className="text-[12.5px] leading-[19px]">
                          {t("見つかった署名アプリ：{names}", { names: nip55Signers.map((s) => s.label).join("、") })}
                        </Txt>
                      )}
                      <View className="flex-row">
                        <Button label={t("署名アプリでログイン")} variant="primary" disabled={busy} onPress={loginSignerApp} />
                      </View>
                    </Option>
                  ) : null}

                  <Option
                    icon="link"
                    color={OPTION_COLORS.remote}
                    title={t("リモート署名")}
                    badge={(!withExtension || !ext) && !(withNip55 && nip55Signers.length > 0) ? t("推奨") : undefined}
                    summary={t("{app} などの署名アプリとつなぐ", { app: signerAppName })}
                    body={t("{app} などの署名アプリとつなぎます。このアプリは秘密鍵を持たず、署名だけを返してもらいます。", { app: signerAppName })}
                    open={mode === "remote"}
                    footer={statusFooter}
                    onOpen={() => openMode("remote")}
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
                                // 直し方は、すぐ消える知らせでなく、このカードの下に残す（読み返せるように）
                                if (ok) return;
                                feedback.error();
                                setError(t("署名アプリが見つかりませんでした。{app} などを入れるか、「コピー」して署名アプリに貼り付けてください", { app: signerAppName }));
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
                      <Button label={t("接続")} variant="primary" disabled={busy} onPress={loginBunker} />
                    </View>
                  </Option>

                  <Option
                    icon="key"
                    color={OPTION_COLORS.local}
                    title={onMac ? t("Mac に保存") : isWeb ? t("秘密鍵を入れる") : t("アプリ内保存")}
                    summary={t("秘密鍵（nsec1… で始まる文字列）を入れてログイン")}
                    body={
                      onMac
                        ? t("nsec を Mac のキーチェーンで守って保存し、アプリを開いたあと最初に使うときに Touch ID で確認します。")
                        : isWeb
                          ? t("nsec を入れます。保存しなければこのタブの中だけで使い、保存するならパスワードで暗号化してこのブラウザに置きます。")
                          : isAndroid
                            ? t("nsec を端末の中の安全な場所に保存し、アプリを開いたあと最初に使うときに指紋・顔の認証で確認します。")
                            : t("nsec を iPhone の中の安全な場所（Keychain）に保存し、アプリを開いたあと最初に使うときに Face ID で確認します。")
                    }
                    open={mode === "local"}
                    footer={statusFooter}
                    onOpen={() => openMode("local")}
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
                    <Txt tone="sub" className="text-[11.5px] leading-[17px]">
                      {t("パスワードで暗号化した鍵（ncryptsec）も入れられます")}
                    </Txt>
                    {!nsec
                      ? backups.map((b) => (
                          <Pressable key={b.pubkey} accessibilityRole="button" hitSlop={6} onPress={() => setNsec(b.ncryptsec)}>
                            <Txt className="text-[12px] underline">
                              {t("このブラウザに保存した鍵を使う（{who}）", { who: `${nip19.npubEncode(b.pubkey).slice(0, 14)}…` })}
                            </Txt>
                          </Pressable>
                        ))
                      : null}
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
                        disabled={busy}
                        onPress={loginLocal}
                      />
                    </View>
                  </Option>

                  <Option
                    icon="eye"
                    color={OPTION_COLORS.readonly}
                    title={t("読み取り専用")}
                    summary={t("見るだけ（投稿・DM はできません）")}
                    body={t("npub を入れるだけで、タイムラインやプロフィールを見られます。投稿・DM・Zap はできません。")}
                    open={mode === "readonly"}
                    footer={statusFooter}
                    onOpen={() => openMode("readonly")}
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
                      <Button label={t("ログイン")} variant="primary" disabled={busy} onPress={loginReadonly} />
                    </View>
                  </Option>
                </>
              )}

              {adding && !creating ? (
                <RowPress
                  accessibilityRole="button"
                  accessibilityLabel={t("新しく作る")}
                  onPress={openCreate}
                  radius={22}
                  className="mx-[16px] my-[5px] min-h-[56px] flex-row items-center gap-[12px] rounded-[22px] bg-panel px-[16px] py-[12px]"
                >
                  <Icon name="user-plus" size={20} tone="accent" />
                  <Txt round className="flex-1 text-[16px]">{t("新しく作る")}</Txt>
                  <Icon name="chevron-right" size={15} tone="sub" />
                </RowPress>
              ) : null}

              <View className="pb-[24px]" />
            </ScrollView>
          </Window>
        </KeyboardAvoidingView>
      )}
    </ScreenFrame>
  );
}
