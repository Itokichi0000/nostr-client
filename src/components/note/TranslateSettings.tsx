// 設定の「投稿の翻訳」：本文の下の「翻訳する」・自動で訳す・訳さない言葉（この端末だけ。src/lib/translatePrefs.ts）と、
// 「翻訳のしかた」：端末の中（初期）・LibreTranslate（URL・API キーは任意）・DeepL（API キー）・Google 翻訳を開く。
// どこへ本文を送るかは、カードの下にいつも 1 行で出す。API キーは src/lib/translateKeys.ts（Keychain・Web はメモリだけ）
import { useEffect, useState } from "react";
import { ZAPSTORE_BUILD } from "@/lib/zapstoreBuild";
import { Platform, Pressable, View } from "react-native";

import { getLang, t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import type { PostLang } from "@/lib/langDetect";
import { usePrefs } from "@/lib/prefs";
import { canTranslateOnDevice, languageName } from "@/lib/translate";
import { deeplPlanOfKey, endpointHost, isApiKeyShape, isServerBackend, normalizeLibreUrl, type TranslateBackend } from "@/lib/translateApi";
import { loadTranslateKeys, setTranslateKey, useTranslateKeys, type TranslateKeyKind } from "@/lib/translateKeys";
import { useTranslatePrefs } from "@/lib/translatePrefs";
import { Button } from "@/components/Button";
import { Block, Card, ChoiceRow, Note, RadioRow, SwitchRow } from "@/components/settings/parts";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";

/** 訳さない言葉に選べる言葉（langDetect が見分けられるもの） */
const LANGS: PostLang[] = ["ja", "en", "zh", "ko", "es", "pt", "de", "fr", "ru"];

export function TranslateSettings() {
  const showLink = useTranslatePrefs((s) => s.showLink);
  const auto = useTranslatePrefs((s) => s.auto);
  const autoServer = useTranslatePrefs((s) => s.autoServer);
  const never = useTranslatePrefs((s) => s.never);
  const backend = useTranslatePrefs((s) => s.backend);
  const host = useServerHost();
  const { setShowLink, setAuto, setAutoServer, setNever } = useTranslatePrefs.getState();
  const onDevice = canTranslateOnDevice();
  const server = isServerBackend(backend);
  const ui = getLang();
  const autoAvailable = backend === "device" ? onDevice : server;
  const autoHint =
    backend === "device"
      ? onDevice
        ? t("見えている投稿だけを、端末の中で訳します")
        : t("この端末では使えません")
      : server
        ? t("見えている投稿の本文を {host} に送ります（1 分に 20 件まで）", { host: host || t("翻訳サーバー") })
        : t("この方法では使えません");
  return (
    <>
      <Card title={t("投稿の翻訳")}>
        <SwitchRow
          icon="translate"
          label={t("本文の下に「翻訳する」を出す")}
          hint={t("画面の言葉と違う言葉の投稿に出します")}
          value={showLink}
          onChange={setShowLink}
        />
        <SwitchRow
          icon="translate"
          label={t("ほかの言葉の投稿を自動で訳す")}
          hint={autoHint}
          value={autoAvailable && (server ? autoServer : auto)}
          disabled={!autoAvailable}
          onChange={server ? setAutoServer : setAuto}
        />
        <Block>
          <Txt className="text-[14px] font-bold">{t("訳さない言葉")}</Txt>
          <Txt tone="sub" className="text-[12px] leading-[17px]">
            {t("読める言葉を選ぶと、その言葉の投稿には「翻訳する」を出さず、自動でも訳しません")}
          </Txt>
          <View className="flex-row flex-wrap gap-[8px]">
            {LANGS.filter((l) => l !== ui).map((l) => {
              const on = never.includes(l);
              const name = languageName(l);
              return (
                <Pressable
                  key={l}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  aria-checked={on}
                  accessibilityLabel={t("訳さない言葉：{lang}", { lang: name })}
                  hitSlop={4}
                  onPress={() => {
                    feedback.tap();
                    setNever(l, !on);
                  }}
                  className={`rounded-full px-[12px] py-[6px] ${on ? "bg-accent" : "bg-chip"}`}
                >
                  <Txt tone={on ? "panel" : "fg"} className="text-[13px] font-bold">
                    {name}
                  </Txt>
                </Pressable>
              );
            })}
          </View>
        </Block>
      </Card>
      <BackendCard />
    </>
  );
}

/** 選んでいる翻訳サーバーのホスト名（設定の値から。サーバーでないとき・URL がないときは空） */
function useServerHost(): string {
  const backend = useTranslatePrefs((s) => s.backend);
  const libreUrl = useTranslatePrefs((s) => s.libreUrl);
  const plan = useTranslatePrefs((s) => s.deeplPlan);
  const dev = usePrefs((s) => s.relayMode === "dev");
  if (backend === "deepl") return plan === "pro" ? "api.deepl.com" : "api-free.deepl.com";
  if (backend === "libre") {
    const base = normalizeLibreUrl(libreUrl, dev);
    return base ? endpointHost(base) : "";
  }
  return "";
}

/** 選べる翻訳のしかた（名前は出すところで t() で訳す） */
const ALL_BACKENDS: { id: TranslateBackend; label: string }[] = [
  { id: "device", label: "端末の中（初期）" }, // i18n-ignore（出すところで t() で訳す）
  { id: "libre", label: "LibreTranslate" },
  { id: "deepl", label: "DeepL" },
  { id: "external", label: "Google 翻訳を開く" }, // i18n-ignore（出すところで t() で訳す）
];
// Zapstore 版は Google 翻訳を出さない（lib/zapstoreBuild.ts）
const BACKENDS = ALL_BACKENDS.filter((b) => !(ZAPSTORE_BUILD && b.id === "external"));

function backendDesc(id: TranslateBackend, onDevice: boolean): string {
  if (id === "device") {
    if (onDevice) return t("このブラウザの中で訳します。本文はどこにも送りません");
    return ZAPSTORE_BUILD ? t("この端末では訳せません。翻訳サーバーを入れると訳せます") : t("この端末では訳せないので、Google 翻訳を開きます");
  }
  if (id === "libre") return t("自分で立てたサーバーなど、URL を入れて使います");
  if (id === "deepl") return t("DeepL の API キーを入れて使います");
  return t("いつもブラウザで Google 翻訳を開きます");
}

/** 「翻訳のしかた」のカード。下の注意には、本文をどこへ送るかをいつも出す */
function BackendCard() {
  const backend = useTranslatePrefs((s) => s.backend);
  const host = useServerHost();
  const onDevice = canTranslateOnDevice();
  useEffect(() => loadTranslateKeys(), []);
  const where =
    backend === "device"
      ? onDevice
        ? t("本文はどこにも送りません（このブラウザの中で訳します）")
        : ZAPSTORE_BUILD
          ? t("本文はどこにも送りません（この端末では訳せません）")
          : t("「翻訳する」を押すと Google 翻訳を開きます（そのとき本文が Google に送られます）")
      : backend === "external"
        ? t("「翻訳する」を押すと Google 翻訳を開きます（そのとき本文が Google に送られます）")
        : host
          ? t("「翻訳する」を押したときだけ、本文を {host} に送ります。秘密鍵の入った投稿は送りません", { host })
          : t("翻訳サーバーの URL を入れるまで、本文はどこにも送りません");
  return (
    <Card title={t("翻訳のしかた")} footer={where} testID="translate-backend">
      {BACKENDS.map((b) => (
        <RadioRow
          key={b.id}
          label={t(b.label)}
          desc={backendDesc(b.id, onDevice)}
          on={backend === b.id}
          accessibilityLabel={t("翻訳のしかた：{name}", { name: t(b.label) })}
          onPress={() => useTranslatePrefs.getState().setBackend(b.id)}
        />
      ))}
      {backend === "libre" ? <LibreConfig /> : null}
      {backend === "deepl" ? <DeeplConfig /> : null}
    </Card>
  );
}

/** LibreTranslate の形のサーバーの URL（入力を確定したときだけ保存する）と、任意の API キー */
function LibreConfig() {
  const saved = useTranslatePrefs((s) => s.libreUrl);
  const dev = usePrefs((s) => s.relayMode === "dev");
  const [text, setText] = useState(saved);
  const [bad, setBad] = useState(false);
  const save = () => {
    if (!text.trim()) {
      useTranslatePrefs.getState().setLibreUrl("");
      setBad(false);
      return;
    }
    const url = normalizeLibreUrl(text, dev);
    if (!url) return setBad(true);
    setBad(false);
    setText(url);
    if (url !== saved) {
      useTranslatePrefs.getState().setLibreUrl(url);
      feedback.tap();
    }
  };
  return (
    <Block>
      <Txt className="text-[14px] font-bold">{t("サーバーの URL")}</Txt>
      <TextField
        value={text}
        onChangeText={setText}
        onSubmitEditing={save}
        onBlur={save}
        placeholder="https://libretranslate.example.com"
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        returnKeyType="done"
        accessibilityLabel={t("LibreTranslate のサーバーの URL")}
      />
      {bad ? <Note tone="hot">{t("https から始まる URL を入れてください")}</Note> : null}
      <ApiKeyField kind="libre" optional />
    </Block>
  );
}

/** DeepL の API キーと、Free・Pro */
function DeeplConfig() {
  const plan = useTranslatePrefs((s) => s.deeplPlan);
  return (
    <>
      <ChoiceRow
        label={t("DeepL のプラン")}
        options={[
          { id: "free", label: "Free" },
          { id: "pro", label: "Pro" },
        ]}
        value={plan}
        onChange={(p) => useTranslatePrefs.getState().setDeeplPlan(p)}
      />
      <Block>
        <ApiKeyField kind="deepl" />
        {Platform.OS === "web" ? <Note>{t("DeepL はブラウザからの通信を受け付けないことがあり、Web 版・Mac アプリでは使えないことがあります")}</Note> : null}
      </Block>
    </>
  );
}

/** API キーを入れる欄。保存したキーは画面に出さない（「保存してあります」と消すボタンだけ） */
function ApiKeyField({ kind, optional }: { kind: TranslateKeyKind; optional?: boolean }) {
  const has = useTranslateKeys((s) => s[kind]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!isApiKeyShape(text)) return setError(t("API キーの形が正しくありません"));
    try {
      await setTranslateKey(kind, text);
      if (kind === "deepl") useTranslatePrefs.getState().setDeeplPlan(deeplPlanOfKey(text));
      setText("");
      setError(null);
      feedback.tap();
    } catch {
      setError(t("API キーを保存できませんでした"));
    }
  };
  return (
    <View className="gap-[8px]">
      <Txt className="text-[14px] font-bold">{optional ? t("API キー（なくてもよい）") : t("API キー")}</Txt>
      {has ? (
        <View className="flex-row items-center gap-[10px]">
          <Txt tone="sub" className="flex-1 text-[13px]">
            {t("保存してあります")}
          </Txt>
          <Button
            label={t("キーを消す")}
            size="sm"
            onPress={() => {
              feedback.tap();
              void setTranslateKey(kind, null);
            }}
          />
        </View>
      ) : (
        <View className="flex-row items-center gap-[8px]">
          <View className="flex-1">
            <TextField
              value={text}
              onChangeText={setText}
              onSubmitEditing={() => void save()}
              placeholder={t("API キー")}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
              textContentType="none"
              returnKeyType="done"
              accessibilityLabel={kind === "deepl" ? t("DeepL の API キー") : t("LibreTranslate の API キー")}
            />
          </View>
          <Button label={t("キーを保存")} size="sm" disabled={!text.trim()} onPress={() => void save()} />
        </View>
      )}
      {error ? <Note tone="hot">{error}</Note> : null}
      <Note>
        {Platform.OS === "web"
          ? t("Web 版・Mac アプリでは API キーを保存しません（開き直したら入れ直してください）")
          : Platform.OS === "android"
            ? t("API キーはこの端末の Keystore にだけ置きます。最後のアカウントからログアウトすると消えます")
            : t("API キーはこの端末の Keychain にだけ置きます。最後のアカウントからログアウトすると消えます")}
      </Note>
    </View>
  );
}
