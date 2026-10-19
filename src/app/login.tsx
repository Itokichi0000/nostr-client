import { useNDKSessionLogin } from "@nostr-dev-kit/react";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { Heading } from "@/components/Heading";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { pubkeyFromInput } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";

/** npub / nprofile / hex、または NIP-05（name@domain）から公開鍵を得る */
async function resolvePubkey(input: string): Promise<string | null> {
  const direct = pubkeyFromInput(input);
  if (direct) return direct;
  const s = input.trim();
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) || /^[^@\s]+\.[^@\s]+$/.test(s)) {
    const user = await ndk.getUserFromNip05(s).catch(() => undefined);
    return user?.pubkey ?? null;
  }
  return null;
}

function Option({ no, title, body, children }: { no: string; title: string; body: string; children?: React.ReactNode }) {
  return (
    <View className="gap-[8px] px-[12px] py-[12px]">
      <View className="flex-row items-baseline gap-[8px]">
        <Txt tone="braise" className="text-[11px]">
          {no}
        </Txt>
        <Txt tone="encre" className="text-[15px]">
          {title}
        </Txt>
      </View>
      <Txt tone="dim" className="text-[12px] leading-[19px]">
        {body}
      </Txt>
      {children}
    </View>
  );
}

export default function LoginScreen() {
  const login = useNDKSessionLogin();
  const setPubkey = useAccount((s) => s.setPubkey);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      const pubkey = await resolvePubkey(input);
      if (!pubkey) {
        setError("npub を読み取れませんでした。npub1… の形で入力してください");
        return;
      }
      // 読み取り専用：署名者なしでセッションを作る（秘密鍵は扱わない）
      await login(ndk.getUser({ pubkey }), true);
      setPubkey(pubkey);
    } catch {
      setError("ログインできませんでした。もう一度お試しください");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <PathBar path={["login.sh"]} />
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Window title="login.sh" status="■ boot">
          <ScrollView keyboardShouldPersistTaps="handled">
            <Heading title="Login" sub="ログイン" />
            <DashedLine />

            <Option no="01" title="読み取り専用" body="npub を入れるだけで、フォローのタイムラインやプロフィールを見られます。投稿はできません。">
              <TextField
                value={input}
                onChangeText={setInput}
                placeholder="npub1…_"
                accessibilityLabel="npub または NIP-05"
                returnKeyType="go"
                onSubmitEditing={submit}
              />
              {error ? (
                <Txt tone="braise" className="text-[12px]">
                  {error}
                </Txt>
              ) : null}
              <View className="flex-row">
                <Button
                  label={busy ? "接続中…" : "ログイン"}
                  variant="primary"
                  size="lg"
                  disabled={busy || input.trim().length === 0}
                  onPress={submit}
                />
              </View>
            </Option>
            <DashedLine />

            <Option
              no="02"
              title="リモート署名（推奨）"
              body="Clave などの署名アプリと bunker:// / nostrconnect:// でつなぎます。このアプリは秘密鍵を持ちません。"
            >
              <View className="flex-row">
                <Button label="フェーズ2で追加" disabled />
              </View>
            </Option>
            <DashedLine />

            <Option no="03" title="アプリ内保存" body="nsec を iPhone の Keychain に保存し、署名のたびに Face ID で確認します。">
              <View className="flex-row">
                <Button label="フェーズ2で追加" disabled />
              </View>
            </Option>
          </ScrollView>
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
