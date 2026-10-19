import { NDKKind, NDKRelayList, normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent, useNDKSessionLogout } from "@nostr-dev-kit/react";
import Constants from "expo-constants";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { DEV_RELAY_URL } from "@/config/relays";
import { useConnectedRelays } from "@/hooks/useRelayCount";
import { npubOf } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { THEME_ORDER, THEMES } from "@/theme/themes";

function Section({ no, title, children }: { no: string; title: string; children: ReactNode }) {
  return (
    <>
      <View className="gap-[10px] px-[12px] py-[12px]">
        <View className="flex-row items-baseline gap-[8px]">
          <Txt tone="braise" className="text-[11px]">
            {no}
          </Txt>
          <Txt tone="encre" accessibilityRole="header" className="text-[15px]">
            {title}
          </Txt>
        </View>
        {children}
      </View>
      <DashedLine />
    </>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <Txt tone="dim" className="text-[11px] leading-[18px]">
      {children}
    </Txt>
  );
}

function RelayRow({
  url,
  label,
  connected,
  onRemove,
}: {
  url: string;
  label?: string;
  connected: boolean;
  onRemove?: () => void;
}) {
  return (
    <View className="flex-row items-center gap-[8px]">
      <Txt tone={connected ? "encre" : "dim"} className="text-[12px]" accessibilityLabel={connected ? "接続中" : "未接続"}>
        {connected ? "●" : "○"}
      </Txt>
      <Txt className="flex-1 text-[13px]" numberOfLines={1}>
        {url.replace(/^wss?:\/\//, "").replace(/\/$/, "")}
      </Txt>
      {label ? (
        <Txt tone="dim" className="text-[11px]">
          [{label}]
        </Txt>
      ) : null}
      {onRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${url} を外す`} hitSlop={10} onPress={onRemove}>
          <Txt tone="dim" className="text-[14px]">
            ×
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

export default function SettingsScreen() {
  const prefs = usePrefs();
  const me = useAccount((s) => s.pubkey);
  const setPubkey = useAccount((s) => s.setPubkey);
  const logout = useNDKSessionLogout();
  const connectedList = useConnectedRelays();
  const connected = useMemo(() => new Set(connectedList), [connectedList]);
  const relayListEvent = useNDKSessionEvent(NDKKind.RelayList);
  const nip65 = useMemo(() => {
    if (!relayListEvent) return [];
    const list = NDKRelayList.from(relayListEvent);
    const read = new Set(list.readRelayUrls.map(normalizeRelayUrl));
    const write = new Set(list.writeRelayUrls.map(normalizeRelayUrl));
    const both = list.bothRelayUrls.map(normalizeRelayUrl);
    both.forEach((u) => (read.add(u), write.add(u)));
    return [...new Set([...read, ...write])].map((url) => ({
      url,
      mode: read.has(url) && write.has(url) ? "read/write" : read.has(url) ? "read" : "write",
    }));
  }, [relayListEvent]);
  const [newRelay, setNewRelay] = useState("");
  const [relayError, setRelayError] = useState<string | null>(null);
  // 起動時のモード（切り替えは再起動後に反映）
  const [bootMode] = useState(prefs.relayMode);

  const isConnected = (url: string) => connected.has(normalizeRelayUrl(url));

  const addRelay = () => {
    setRelayError(null);
    const raw = newRelay.trim();
    if (!/^wss?:\/\/[^\s]+$/.test(raw)) {
      setRelayError("wss:// から始まる URL を入力してください");
      return;
    }
    const url = normalizeRelayUrl(raw);
    prefs.addRelay(url);
    if (bootMode === "public") ndk.addExplicitRelay(url, undefined, true);
    setNewRelay("");
  };

  const removeRelay = (url: string) => {
    prefs.removeRelay(url);
    if (bootMode === "public") ndk.pool.removeRelay(normalizeRelayUrl(url));
  };

  const doLogout = () => {
    if (me) logout(me);
    setPubkey(null);
  };

  return (
    <ScreenFrame>
      <PathBar path={["me.usr", "settings.cfg"]} back="Me" />
      <Window title="settings.cfg" status="■ config">
        <ScrollView keyboardShouldPersistTaps="handled">
          <Section no="01" title="テーマ">
            <View className="flex-row flex-wrap gap-[6px]">
              {THEME_ORDER.map((id) => {
                const t = THEMES[id];
                const selected = prefs.themeId === id;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    onPress={() => prefs.setTheme(id)}
                    className={`w-[48%] flex-row items-center gap-[8px] border-2 px-[8px] py-[8px] ${selected ? "border-encre bg-encre" : "border-line"}`}
                  >
                    <View className="flex-row">
                      {(["papier", "braise", "encre", "creme"] as const).map((k) => (
                        <View key={k} style={{ width: 10, height: 18, backgroundColor: t.colors[k] }} />
                      ))}
                    </View>
                    <Txt tone={selected ? "papier" : "creme"} className="text-[12px]" numberOfLines={1}>
                      {t.label}
                    </Txt>
                  </Pressable>
                );
              })}
            </View>
          </Section>

          <Section no="02" title="ブラウン管効果">
            <View className="flex-row gap-[6px]">
              <Button label="ON" variant={prefs.crt ? "selected" : "outline"} onPress={() => prefs.setCrt(true)} />
              <Button label="OFF" variant={prefs.crt ? "outline" : "selected"} onPress={() => prefs.setCrt(false)} />
            </View>
            <Note>画面の縁の暗さと走査線。見づらいときはオフにしてください。</Note>
          </Section>

          <Section no="03" title="リレー">
            <View className="flex-row gap-[6px]">
              <Button
                label="公開リレー"
                variant={prefs.relayMode === "public" ? "selected" : "outline"}
                onPress={() => prefs.setRelayMode("public")}
              />
              <Button
                label="開発リレー"
                variant={prefs.relayMode === "dev" ? "selected" : "outline"}
                onPress={() => prefs.setRelayMode("dev")}
              />
            </View>
            {prefs.relayMode !== bootMode ? <Note>切り替えはアプリの再起動後に反映されます。</Note> : null}

            {bootMode === "dev" ? (
              <>
                <RelayRow url={DEV_RELAY_URL} connected={isConnected(DEV_RELAY_URL)} />
                <Note>開発モードではこのテスト用リレーにだけ接続します（公開リレーには投稿しません）。</Note>
              </>
            ) : (
              <>
                {prefs.relays.map((url) => (
                  <RelayRow key={url} url={url} connected={isConnected(url)} onRemove={() => removeRelay(url)} />
                ))}
                <TextField
                  value={newRelay}
                  onChangeText={setNewRelay}
                  placeholder="wss://relay.example_"
                  accessibilityLabel="追加するリレーの URL"
                  keyboardType="url"
                  returnKeyType="done"
                  onSubmitEditing={addRelay}
                />
                {relayError ? (
                  <Txt tone="braise" className="text-[12px]">
                    {relayError}
                  </Txt>
                ) : null}
                <View className="flex-row gap-[6px]">
                  <Button label="＋ 追加" variant="accent" onPress={addRelay} />
                  <Button label="初期値に戻す" onPress={prefs.resetRelays} />
                </View>
                <Note>
                  ここで選んだリレーに加えて、フォローしている人の書き込みリレー（NIP-65）からも読み込みます。
                </Note>
              </>
            )}
          </Section>

          <Section no="04" title="自分のリレー一覧（NIP-65）">
            {nip65.length > 0 ? (
              nip65.map(({ url, mode }) => (
                <RelayRow key={url} url={url} label={mode} connected={isConnected(url)} />
              ))
            ) : (
              <Note>{relayListEvent ? "リレーが登録されていません。" : "kind 10002 がまだ見つかっていません。"}</Note>
            )}
            <Note>編集は署名が必要なため、フェーズ2で追加します。</Note>
          </Section>

          <Section no="05" title="アカウント">
            <Txt className="text-[12px]" selectable numberOfLines={1} ellipsizeMode="middle">
              {me ? npubOf(me) : "-"}
            </Txt>
            <Note>読み取り専用でログイン中です。</Note>
            <View className="flex-row">
              <Button label="ログアウト" onPress={doLogout} />
            </View>
          </Section>

          <View className="px-[12px] py-[12px]">
            <Txt tone="dim" className="text-[11px]">
              Sats-OS / nostr v{Constants.expoConfig?.version ?? "0.0.0"} · phase 1
            </Txt>
          </View>
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
