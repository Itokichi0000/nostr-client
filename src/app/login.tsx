import { NDKNip46Signer, type NDKSigner } from "@nostr-dev-kit/ndk";
import { useNDKSessionLogin } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, View } from "react-native";

import { Bitty } from "@/components/Bitty";
import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { Heading } from "@/components/Heading";
import { Icon } from "@/components/icons/Icon";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { NIP46_RELAY } from "@/config/relays";
import { feedback } from "@/lib/feedback";
import { resolvePubkey } from "@/nostr/actions";
import { goBack } from "@/lib/nav";
import { useAccount, useSwitchAccount } from "@/nostr/account";
import { NDKBiometricKeySigner } from "@/nostr/biometricSigner";
import { ndk } from "@/nostr/ndk";

/** リモート署名で求める権限（NIP-46 perms） */
const PERMS = [
  "sign_event:0",
  "sign_event:1",
  "sign_event:3",
  "sign_event:6",
  "sign_event:7",
  "sign_event:13",
  "sign_event:9734",
  "sign_event:10002",
  "sign_event:10050",
  "nip44_encrypt",
  "nip44_decrypt",
  "nip04_encrypt",
  "nip04_decrypt",
].join(",");

type Mode = "remote" | "local" | "readonly";

function Option({
  no,
  title,
  body,
  open,
  onOpen,
  children,
}: {
  no: string;
  title: string;
  body: string;
  open: boolean;
  onOpen: () => void;
  children?: ReactNode;
}) {
  return (
    <View className={`gap-[8px] px-[12px] py-[12px] ${open ? "bg-grid" : ""}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={onOpen}
        hitSlop={8}
        className="flex-row items-center gap-[8px]"
      >
        <Txt tone="braise" className="text-[11px]">
          {no}
        </Txt>
        <Icon name={open ? "chevron-down" : "chevron-right"} size={16} tone="encre" />
        <Txt tone="encre" className="flex-1 text-[15px]">
          {title}
        </Txt>
      </Pressable>
      <Txt tone="dim" className="text-[12px] leading-[19px]">
        {body}
      </Txt>
      {open ? children : null}
    </View>
  );
}

function ErrorText({ children }: { children: string | null }) {
  if (!children) return null;
  return (
    <Txt tone="braise" className="text-[12px]" accessibilityLiveRegion="polite">
      {children}
    </Txt>
  );
}

export default function LoginScreen() {
  const login = useNDKSessionLogin();
  const switchAccount = useSwitchAccount();
  // ログイン済みで開いたときは「アカウントを追加」（設定・Me から）
  const [adding] = useState(() => !!useAccount.getState().pubkey);
  const [mode, setMode] = useState<Mode>("remote");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [npub, setNpub] = useState("");
  const [bunker, setBunker] = useState("");
  const [nsec, setNsec] = useState("");
  const [connectUri, setConnectUri] = useState<string | null>(null);
  const pendingSigner = useRef<NDKNip46Signer | null>(null);

  // 画面を離れたら待ち受け中のリモート署名を止める
  useEffect(() => () => pendingSigner.current?.stop(), []);

  const finish = async (signerOrPubkey: NDKSigner | string) => {
    const pubkey =
      typeof signerOrPubkey === "string"
        ? (await login(ndk.getUser({ pubkey: signerOrPubkey }), true), signerOrPubkey)
        : await login(signerOrPubkey, true);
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
      const signer = NDKNip46Signer.bunker(ndk, bunker.trim());
      pendingSigner.current = signer;
      signer.on("authUrl", (url: string) => Linking.openURL(url).catch(() => {}));
      await signer.blockUntilReady();
      await finish(signer);
      setBunker("");
    });

  const startNostrConnect = () =>
    run(async () => {
      pendingSigner.current?.stop();
      const signer = NDKNip46Signer.nostrconnect(ndk, NIP46_RELAY, undefined, {
        name: "Sats-OS nostr",
        perms: PERMS,
      });
      pendingSigner.current = signer;
      setConnectUri(signer.nostrConnectUri ?? null);
      // 署名アプリで承認されるまで待つ
      await signer.blockUntilReady();
      await finish(signer);
    });

  const loginLocal = () =>
    run(async () => {
      if (!/^nsec1[02-9ac-hj-np-z]+$/.test(nsec.trim())) throw new Error("nsec1… の形で入力してください");
      const signer = await NDKBiometricKeySigner.save(nsec, ndk);
      setNsec("");
      await finish(signer);
    });

  return (
    <ScreenFrame>
      <PathBar path={adding ? ["me.usr", "accounts", "add.sh"] : ["login.sh"]} back={adding ? "戻る" : undefined} />
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Window
          title={adding ? "add.sh" : "login.sh"}
          status={adding ? "■ account" : "■ boot"}
          onClose={adding ? goBack : undefined}
        >
          <ScrollView keyboardShouldPersistTaps="handled">
            <Heading title="Login" sub={adding ? "アカウントを追加" : "ログイン"} />
            <View className="flex-row items-center gap-[12px] px-[12px] pb-[12px]">
              <Bitty size={48} />
              <Txt tone="dim" className="flex-1 text-[12px] leading-[19px]">
                Sats-OS の nostr へようこそ。新しい鍵は作りません。いま使っているアカウントでログインしてください。
              </Txt>
            </View>
            <DashedLine />

            <Option
              no="01"
              title="リモート署名（推奨）"
              body="Clave などの署名アプリとつなぎます。このアプリは秘密鍵を持たず、署名だけを返してもらいます。"
              open={mode === "remote"}
              onOpen={() => setMode("remote")}
            >
              <Txt className="text-[12px]">A. 署名アプリでこの接続を承認する（nostrconnect://）</Txt>
              {connectUri ? (
                <View className="gap-[6px]">
                  <Txt tone="dim" className="text-[11px]" numberOfLines={2} ellipsizeMode="middle" selectable>
                    {connectUri}
                  </Txt>
                  <View className="flex-row flex-wrap gap-[6px]">
                    <Button label="署名アプリで開く" variant="primary" onPress={() => Linking.openURL(connectUri).catch(() => {})} />
                    <Button label="コピー" onPress={() => Clipboard.setStringAsync(connectUri)} />
                  </View>
                  <Txt tone="dim" className="text-[11px]">
                    {">"} 承認を待っています_
                  </Txt>
                </View>
              ) : (
                <View className="flex-row">
                  <Button label="接続を作る" variant="accent" disabled={busy} onPress={startNostrConnect} />
                </View>
              )}
              <Txt className="pt-[8px] text-[12px]">B. 署名アプリの接続文字列を貼り付ける（bunker://）</Txt>
              <TextField
                value={bunker}
                onChangeText={setBunker}
                placeholder="bunker://…_"
                accessibilityLabel="bunker 接続文字列"
                returnKeyType="go"
                onSubmitEditing={loginBunker}
              />
              <View className="flex-row">
                <Button label="接続" variant="accent" disabled={busy || !bunker.trim()} onPress={loginBunker} />
              </View>
            </Option>
            <DashedLine />

            <Option
              no="02"
              title="アプリ内保存"
              body="nsec を iPhone の Keychain に保存し、署名のたびに Face ID で確認します。新しい鍵は作れません。"
              open={mode === "local"}
              onOpen={() => setMode("local")}
            >
              <TextField
                value={nsec}
                onChangeText={setNsec}
                placeholder="nsec1…_"
                accessibilityLabel="nsec"
                secureTextEntry
                textContentType="password"
                returnKeyType="go"
                onSubmitEditing={loginLocal}
              />
              <View className="flex-row">
                <Button label="Keychain に保存してログイン" variant="accent" disabled={busy || !nsec.trim()} onPress={loginLocal} />
              </View>
            </Option>
            <DashedLine />

            <Option
              no="03"
              title="読み取り専用"
              body="npub を入れるだけで、タイムラインやプロフィールを見られます。投稿・DM・Zap はできません。"
              open={mode === "readonly"}
              onOpen={() => setMode("readonly")}
            >
              <TextField
                value={npub}
                onChangeText={setNpub}
                placeholder="npub1…_"
                accessibilityLabel="npub または NIP-05"
                returnKeyType="go"
                onSubmitEditing={loginReadonly}
              />
              <View className="flex-row">
                <Button label="ログイン" variant="accent" disabled={busy || !npub.trim()} onPress={loginReadonly} />
              </View>
            </Option>
            <DashedLine />

            <View className="p-[12px]">
              <ErrorText>{error}</ErrorText>
              {busy ? (
                <Txt tone="dim" className="text-[12px]">
                  {">"} 接続中_
                </Txt>
              ) : null}
            </View>
          </ScrollView>
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
