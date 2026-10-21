// ログイン画面の「新しく作る」。名前を決めて鍵を作り、nsec を控えてもらってから始める。
// nsec は画面に出すだけで、ログ・AsyncStorage には入れない（iPhone は Keychain、Web はパスワードで暗号化して保存）
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { NDKBiometricKeySigner } from "@/nostr/biometricSigner";
import { ndk } from "@/nostr/ndk";
import { generateKey, publishStarterEvents, type NewKey } from "@/nostr/newAccount";

const isWeb = Platform.OS === "web";
/** Web 版で鍵を暗号化するパスワードの短さの下限 */
export const MIN_PASSWORD = 8;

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
      <Check checked={keep} onChange={setKeep} label="このブラウザに保存する（パスワードで暗号化。開き直したときにパスワードを聞きます）" />
      {keep ? (
        <>
          <TextField
            value={password}
            onChangeText={setPassword}
            placeholder={`パスワード（${MIN_PASSWORD} 文字以上）`}
            accessibilityLabel="鍵を暗号化するパスワード"
            secureTextEntry
            textContentType="newPassword"
          />
          <TextField
            value={confirm}
            onChangeText={setConfirm}
            placeholder="もう一度"
            accessibilityLabel="パスワードをもう一度"
            secureTextEntry
            textContentType="newPassword"
          />
          {password && password.length < MIN_PASSWORD ? (
            <Txt tone="hot" className="text-[12px]">
              {MIN_PASSWORD} 文字以上にしてください
            </Txt>
          ) : confirm && confirm !== password ? (
            <Txt tone="hot" className="text-[12px]">
              パスワードが合っていません
            </Txt>
          ) : null}
        </>
      ) : (
        <Txt tone="sub" className="text-[12px] leading-[18px]">
          保存しないと、再読み込みしたときに読み取り専用に戻ります（控えた nsec でまたログインできます）。
        </Txt>
      )}
    </View>
  );
}

export const passwordReady = (keep: boolean, password: string, confirm: string) =>
  !keep || (password.length >= MIN_PASSWORD && password === confirm);

export function CreateAccount({
  busy,
  run,
  onCreated,
}: {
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

  // 画面を離れたら、作った鍵を手元から消す
  useEffect(() => () => setKey(null), []);

  const reset = () => {
    setKey(null);
    setShown(false);
    setSaved(false);
  };

  const copyNsec = async () => {
    if (!key) return;
    await Clipboard.setStringAsync(key.nsec);
    toast("nsec をコピーしました。控えたらクリップボードを消してください");
  };

  const start = () =>
    run(async () => {
      if (!key) return;
      const signer = await NDKBiometricKeySigner.save(key.nsec, ndk, { password: isWeb && keep ? password : undefined });
      try {
        await publishStarterEvents(key.nsec, { name, about });
      } catch {
        toast("プロフィールをリレーに届けられませんでした。マイページの「編集」から出し直してください", "error");
      }
      await onCreated(signer);
      setKey(null);
    });

  if (!key) {
    return (
      <View className="gap-[8px]">
        <TextField value={name} onChangeText={setName} placeholder="名前（あとで変えられます）" accessibilityLabel="名前" maxLength={60} />
        <TextField value={about} onChangeText={setAbout} placeholder="ひとこと（なくてもよい）" accessibilityLabel="自己紹介" maxLength={200} />
        <View className="flex-row">
          <Button label="鍵を作る" icon="key" variant="primary" disabled={busy || !name.trim()} onPress={() => setKey(generateKey())} />
        </View>
      </View>
    );
  }

  return (
    <View className="gap-[10px]">
      <View className="gap-[4px]">
        <Txt className="text-[12px] font-bold">公開鍵（npub）— 人に教えてよいもの</Txt>
        <Txt tone="sub" className="text-[12px]" selectable numberOfLines={2} ellipsizeMode="middle">
          {key.npub}
        </Txt>
      </View>
      <View className="gap-[6px] rounded-[14px] border border-hot p-[12px]">
        <View className="flex-row items-center gap-[6px]">
          <Icon name="lock" size={15} tone="hot" />
          <Txt tone="hot" className="text-[12px] font-bold">
            秘密鍵（nsec）— 誰にも見せない
          </Txt>
        </View>
        <Txt className="text-[12px]" selectable={shown} numberOfLines={shown ? 3 : 1} accessibilityLabel={shown ? key.nsec : "秘密鍵（隠しています）"}>
          {shown ? key.nsec : "nsec1••••••••••••••••••••••••••••••••"}
        </Txt>
        <View className="flex-row flex-wrap gap-[6px]">
          <Button size="sm" icon={shown ? "eye-off" : "eye"} label={shown ? "隠す" : "表示"} onPress={() => setShown(!shown)} />
          <Button size="sm" icon="copy" label="コピー" onPress={copyNsec} />
        </View>
        <Txt tone="sub" className="text-[12px] leading-[18px]">
          これがこのアカウントの「合い言葉」です。なくすと二度とログインできず、誰にも戻せません。パスワード管理アプリなどに控えてください。
          {isWeb ? "" : "この iPhone では Keychain に保存し、署名のたびに Face ID で確かめます。"}
        </Txt>
      </View>
      {isWeb ? (
        <PasswordFields password={password} setPassword={setPassword} confirm={confirm} setConfirm={setConfirm} keep={keep} setKeep={setKeep} />
      ) : null}
      <Check checked={saved} onChange={setSaved} label="nsec を安全な場所に控えました" />
      <View className="flex-row flex-wrap gap-[6px]">
        <Button
          label="このアカウントで始める"
          variant="primary"
          disabled={busy || !saved || (isWeb && !passwordReady(keep, password, confirm))}
          onPress={start}
        />
        <Button label="作り直す" disabled={busy} onPress={reset} />
      </View>
    </View>
  );
}
