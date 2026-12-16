// ログイン画面の「新しく作る」。名前を決めて鍵を作り、nsec を控えてもらってから始める。
// nsec は画面に出すだけで、ログ・AsyncStorage には入れない（iPhone は Keychain、Web はパスワードで暗号化して保存）
import { markTip } from "@/lib/beginnerTips";
import { copySecret, SECRET_CLEAR_SEC } from "@/lib/secretClipboard";
import { useEffect, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { isDesktop } from "@/lib/desktop";
import { isAndroid } from "@/lib/deviceWords";
import { passwordStrength } from "@/lib/passwordStrength";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { NDKBiometricKeySigner } from "@/nostr/biometricSigner";
import { ndk } from "@/nostr/ndk";
import { generateKey, publishStarterEvents, showStarterProfile, type NewKey } from "@/nostr/newAccount";
import { ErrorText } from "./ErrorText";
import { SeedWordsBackup } from "./SeedWords";
import { t } from "@/i18n";

const isWeb = Platform.OS === "web";
/** 鍵をパスワードで暗号化して保存する（ブラウザの Web 版だけ。Mac 版はキーチェーンで守る） */
const withPassword = isWeb && !isDesktop();
/**
 * Web 版で鍵を暗号化するパスワードの短さの下限。暗号化した鍵（ncryptsec）が読まれると、
 * パスワードを手元で何度でも試せるので、短いと当てられてしまう
 */
export const MIN_PASSWORD = 12;

/** パスワードの強さの目安（長さと、まぜた文字の種類だけで見る） */
function StrengthHint({ password }: { password: string }) {
  const strength = passwordStrength(password, MIN_PASSWORD);
  if (strength === "short") return null;
  return (
    <Txt tone={strength === "weak" ? "hot" : "sub"} className="text-[12px] leading-[18px]">
      {strength === "weak"
        ? t("かんたんすぎます。言葉を 3 つ以上つなげるか、数字・記号もまぜてください")
        : strength === "fair"
          ? t("ふつうの強さです。長くするほど当てられにくくなります")
          : t("強いパスワードです")}
    </Txt>
  );
}

function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      hitSlop={6}
      className="flex-row items-center gap-[10px]"
    >
      <View
        className={`h-[22px] w-[22px] items-center justify-center rounded-[7px] border-2 ${checked ? "border-accent bg-accent" : "border-line bg-panel"}`}
      >
        {checked ? <Icon name="check" size={14} tone="panel" weight={2.6} /> : null}
      </View>
      <Txt className="flex-1 text-[13px] leading-[19px]">{label}</Txt>
    </Pressable>
  );
}

/** Web 版：鍵をこのブラウザに保存するためのパスワード。保存しないを選ぶとこのタブだけ */
export function PasswordFields({
  password,
  setPassword,
  confirm,
  setConfirm,
  keep,
  setKeep,
}: {
  password: string;
  setPassword: (v: string) => void;
  confirm: string;
  setConfirm: (v: string) => void;
  keep: boolean;
  setKeep: (v: boolean) => void;
}) {
  return (
    <View className="gap-[8px]">
      <Check checked={keep} onChange={setKeep} label={t("このブラウザに保存する（パスワードで暗号化。開き直したときにパスワードを聞きます）")} />
      {keep ? (
        <>
          <TextField
            value={password}
            onChangeText={setPassword}
            placeholder={t("パスワード（{n} 文字以上）", { n: MIN_PASSWORD })}
            accessibilityLabel={t("鍵を暗号化するパスワード")}
            secureTextEntry
            textContentType="newPassword"
          />
          <TextField
            value={confirm}
            onChangeText={setConfirm}
            placeholder={t("もう一度")}
            accessibilityLabel={t("パスワードをもう一度")}
            secureTextEntry
            textContentType="newPassword"
          />
          {password && password.length < MIN_PASSWORD ? (
            <Txt tone="hot" className="text-[12px]">
              {t("{n} 文字以上にしてください", { n: MIN_PASSWORD })}
            </Txt>
          ) : confirm && confirm !== password ? (
            <Txt tone="hot" className="text-[12px]">
              {t("パスワードが合っていません")}
            </Txt>
          ) : password ? (
            <StrengthHint password={password} />
          ) : null}
        </>
      ) : (
        <Txt tone="sub" className="text-[12px] leading-[18px]">
          {t("保存しないと、再読み込みしたときに読み取り専用に戻ります（控えた nsec でまたログインできます）。")}
        </Txt>
      )}
    </View>
  );
}

export function CreateAccount({
  busy,
  run,
  onCreated,
  active = true,
}: {
  /** 見えているか。ほかの方式を開いているあいだは隠されるだけで、作りかけ（名前・鍵・チェック）は残る */
  active?: boolean;
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
  onCreated: (signer: NDKBiometricKeySigner) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [key, setKey] = useState<NewKey | null>(null);
  const [shown, setShown] = useState(false);
  const [saved, setSaved] = useState(false);
  const [keep, setKeep] = useState(true);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // ボタンのすぐ下に出す、いまの様子とうまくいかなかった理由（画面の下の方に出しても気づかないので）
  const [status, setStatus] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [making, setMaking] = useState(false);

  // 隠されたら、表示していた nsec・12 語を隠し直す（次に開いたとき、画面に出たままにしない）
  const [wasActive, setWasActive] = useState(active);
  const [hides, setHides] = useState(0);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) {
      setShown(false);
      setHides(hides + 1);
    }
  }

  // 画面を離れたら、作った鍵を手元から消す
  useEffect(() => () => setKey(null), []);

  const reset = () => {
    setKey(null);
    setShown(false);
    setSaved(false);
  };

  const copyNsec = async () => {
    if (!key) return;
    await copySecret(key.nsec);
    toast(t("nsec をコピーしました。{n} 秒たつとクリップボードから消します", { n: SECRET_CLEAR_SEC }), "ok", { ms: 6000 });
  };

  const makeKey = () => {
    if (!name.trim()) {
      setProblem(t("名前を入れてください（あとで変えられます）"));
      return;
    }
    setProblem(null);
    // 12 語の言葉から鍵を導くのに少し時間がかかるので、先に「作っています」を描いてから
    setMaking(true);
    setTimeout(() => {
      setKey(generateKey());
      setMaking(false);
    }, 40);
  };

  // 「あとで控える」を出せるのは、鍵がこの端末に残るときだけ（保存しない Web 版で控えずに始めると、二度と入れなくなる）
  const canLater = !withPassword || keep;
  const start = (later = false) => {
    if (!key || busy) return;
    // 押せないボタンにすると、なぜ進まないのかがわからない。押したら足りないものを知らせる
    if (!saved && !(later && canLater)) {
      return setProblem(
        key.words
          ? t("秘密鍵（nsec）か 12 語の言葉を控えたら、下の「…安全な場所に控えました」にチェックを入れてください")
          : t("nsec を控えたら、下の「nsec を安全な場所に控えました」にチェックを入れてください"),
      );
    }
    if (withPassword && keep && password.length < MIN_PASSWORD) return setProblem(t("パスワードは {n} 文字以上にしてください", { n: MIN_PASSWORD }));
    if (withPassword && keep && password !== confirm) return setProblem(t("2 つのパスワードが合っていません"));
    setProblem(null);
    const nsec = key.nsec;
    const profile = { name, about };
    return run(async () => {
      try {
        setStatus(withPassword && keep ? t("鍵をパスワードで暗号化しています…") : withPassword ? t("準備しています…") : t("キーチェーンに保存しています…"));
        // 暗号化は数秒かかり、そのあいだ画面が止まるので、先に今の様子を描いてから始める
        await new Promise((r) => setTimeout(r, 60));
        const signer = await NDKBiometricKeySigner.save(nsec, ndk, { password: withPassword && keep ? password : undefined });
        setStatus(t("ログインしています…"));
        // プロフィールは先に手元に入れ、リレーへは裏で送る（リレーが遅くても待たせない）
        showStarterProfile(signer.pubkey, profile);
        // はじめての人への案内（自己紹介のカード）と、まだ控えていない印（マイページに札を出す）
        markTip(signer.pubkey, "newAccount");
        if (later && !saved) markTip(signer.pubkey, "keyNotBackedUp");
        await onCreated(signer);
        publishStarterEvents(nsec, profile).catch(() =>
          toast(t("プロフィールをリレーに届けられませんでした。マイページの「編集」から保存し直してください"), "error"),
        );
        toast(t("アカウントを作りました。ようこそ！"));
      } catch (e) {
        setStatus(null);
        setProblem(e instanceof Error ? e.message : String(e));
        throw e;
      }
    });
  };

  if (!key) {
    return (
      <View className="gap-[8px]">
        <TextField value={name} onChangeText={setName} placeholder={t("名前（あとで変えられます）")} accessibilityLabel={t("名前")} maxLength={60} />
        <TextField value={about} onChangeText={setAbout} placeholder={t("ひとこと（なくてもよい）")} accessibilityLabel={t("自己紹介")} maxLength={200} />
        <View className="flex-row">
          <Button label={making ? t("作っています…") : t("鍵を作る")} icon="key" variant="primary" disabled={busy || making} onPress={makeKey} />
        </View>
        <ErrorText>{problem}</ErrorText>
      </View>
    );
  }

  return (
    <View className="gap-[10px]">
      <View className="gap-[4px]">
        <Txt className="text-[12px] font-bold">{t("公開鍵（npub）— 人に教えてよいもの")}</Txt>
        <Txt tone="sub" className="text-[12px]" selectable numberOfLines={2} ellipsizeMode="middle">
          {key.npub}
        </Txt>
      </View>
      <View className="gap-[6px] rounded-[14px] border border-hot p-[12px]">
        <View className="flex-row items-center gap-[6px]">
          <Icon name="lock" size={15} tone="hot" />
          <Txt tone="hot" className="text-[12px] font-bold">
            {t("秘密鍵（nsec）— 誰にも見せない")}
          </Txt>
        </View>
        <Txt className="text-[12px]" selectable={shown} numberOfLines={shown ? 3 : 1} accessibilityLabel={shown ? t("秘密鍵（表示中。読み上げません）") : t("秘密鍵（隠しています）")}>
          {shown ? key.nsec : "nsec1••••••••••••••••••••••••••••••••"}
        </Txt>
        <View className="flex-row flex-wrap gap-[6px]">
          <Button size="sm" icon={shown ? "eye-off" : "eye"} label={shown ? t("隠す") : t("表示")} onPress={() => setShown(!shown)} />
          <Button size="sm" icon="copy" label={t("コピー")} onPress={copyNsec} />
        </View>
        <Txt tone="sub" className="text-[12px] leading-[18px]">
          {t("これがこのアカウントの「合い言葉」です。なくすと二度とログインできず、誰にも戻せません。パスワード管理アプリなどに控えてください。")}
          {t("コピーしたものは {n} 秒で消えるので、すぐに貼り付けてください。", { n: SECRET_CLEAR_SEC })}
          {isDesktop()
            ? t("この Mac のキーチェーンで守って保存し、アプリを開いたあと最初に使うときに Touch ID で確かめます。")
            : isWeb
              ? ""
              : isAndroid
                ? t("この端末の中の安全な場所に保存し、アプリを開いたあと最初に使うときに指紋・顔の認証で確かめます。")
                : t("この iPhone の中の安全な場所（Keychain）に保存し、アプリを開いたあと最初に使うときに Face ID で確かめます。")}
        </Txt>
      </View>
      {key.words ? <SeedWordsBackup key={hides} words={key.words} /> : null}
      {withPassword ? (
        <PasswordFields password={password} setPassword={setPassword} confirm={confirm} setConfirm={setConfirm} keep={keep} setKeep={setKeep} />
      ) : null}
      {/* 12 語でも控えられる（どちらか片方でよい）と上で案内しているので、チェックの文も合わせる */}
      <Check checked={saved} onChange={setSaved} label={key.words ? t("秘密鍵（nsec）か 12 語の言葉を、安全な場所に控えました") : t("nsec を安全な場所に控えました")} />
      <View className="flex-row flex-wrap gap-[6px]">
        <Button label={busy ? t("作っています…") : t("このアカウントで始める")} variant="primary" disabled={busy} onPress={() => start()} />
        <Button label={t("作り直す")} disabled={busy} onPress={reset} />
      </View>
      {canLater && !saved ? (
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => start(true)} hitSlop={8} style={{ alignSelf: "flex-start" }}>
          <Txt tone="sub" className="text-[12.5px] underline">
            {t("あとで控える（控えるまでマイページに印を出します）")}
          </Txt>
        </Pressable>
      ) : null}
      {status && busy ? (
        <Txt tone="sub" className="text-[12px]" accessibilityLiveRegion="polite">
          {status}
        </Txt>
      ) : null}
      <ErrorText>{problem}</ErrorText>
    </View>
  );
}
