import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, profileFromEvent } from "@nostr-dev-kit/ndk";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { useEffect, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { toast } from "@/components/overlay/Toast";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Note, Section } from "@/components/settings/parts";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { FONT_DOT } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";

const FETCH_TIMEOUT_MS = 8000;

type Field = { key: string; label: string; placeholder: string; multiline?: boolean; url?: boolean };

const FIELDS: Field[] = [
  { key: "display_name", label: "表示名", placeholder: "ましゅ〜_" },
  { key: "name", label: "ユーザー名", placeholder: "mashu_" },
  { key: "about", label: "自己紹介", placeholder: "about_", multiline: true },
  { key: "picture", label: "アイコン画像の URL", placeholder: "https://…_", url: true },
  { key: "banner", label: "バナー画像の URL", placeholder: "https://…_", url: true },
  { key: "website", label: "Web サイト", placeholder: "https://…_", url: true },
  { key: "nip05", label: "NIP-05", placeholder: "name@example.com_", url: true },
  { key: "lud16", label: "ライトニングアドレス", placeholder: "name@wallet.example_", url: true },
];

/**
 * 自分のプロフィール（kind 0）の編集。保存の直前に最新の kind 0 を取り直し、
 * このアプリが知らない項目（ほかのクライアントが書いたもの）は消さずに残す
 */
export default function ProfileEditScreen() {
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const [raw, setRaw] = useState<Record<string, unknown> | null>(null);
  // kind 0 のタグ（NIP-30 の絵文字、NIP-39 の外部アカウントなど）も保存し直すときに残す
  const rawTags = useRef<string[][]>([]);
  const [found, setFound] = useState<boolean | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const edited = useRef(false);

  const fetchLatest = async (): Promise<{ content: Record<string, unknown>; tags: string[][]; exists: boolean }> => {
    // リレーが応えないときも待ち続けないよう、上限時間を設ける（見つからない扱いにして、保存前に確認する）
    const event = await Promise.race([
      ndk.fetchEvent(
        { kinds: [NDKKind.Metadata], authors: [me!] },
        { cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, groupable: false },
      ),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), FETCH_TIMEOUT_MS)),
    ]);
    if (!event) return { content: {}, tags: [], exists: false };
    try {
      return { content: JSON.parse(event.content) as Record<string, unknown>, tags: event.tags, exists: true };
    } catch {
      return { content: {}, tags: event.tags, exists: true };
    }
  };

  useEffect(() => {
    if (!me) return;
    let alive = true;
    fetchLatest()
      .then(({ content, tags, exists }) => {
        if (!alive) return;
        setRaw(content);
        rawTags.current = tags;
        setFound(exists);
        if (edited.current) return;
        const v: Record<string, string> = {};
        for (const f of FIELDS) {
          const value = content[f.key] ?? (f.key === "display_name" ? content.displayName : undefined);
          v[f.key] = typeof value === "string" ? value : "";
        }
        setValues(v);
      })
      .catch(() => {
        if (alive) {
          setRaw({});
          setFound(false);
        }
      });
    return () => {
      alive = false;
    };
    // 開いたときに 1 回だけ読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  const set = (key: string, value: string) => {
    edited.current = true;
    setValues((v) => ({ ...v, [key]: value }));
  };

  const publish = async () => {
    if (!me) return;
    setBusy(true);
    try {
      // ほかの端末で変えた内容を消さないよう、保存の直前にもう一度取り直して重ねる。
      // 取り直せなかったときは、開いたときに読めた内容を土台にする（空から作り直さない）
      const latest = await fetchLatest().catch(() => null);
      const base = latest?.exists ? latest : { content: raw ?? {}, tags: rawTags.current };
      const next: Record<string, unknown> = { ...base.content };
      for (const f of FIELDS) {
        const value = (values[f.key] ?? "").trim();
        if (value) next[f.key] = value;
        else delete next[f.key];
      }
      // 古いクライアント向けの displayName もそろえる
      if ("displayName" in next || values.display_name) next.displayName = next.display_name;
      if (!next.displayName) delete next.displayName;

      const event = new NDKEvent(ndk, { kind: NDKKind.Metadata, content: JSON.stringify(next), tags: base.tags });
      await event.publishReplaceable();
      useUserProfilesStore.getState().setProfile(me, profileFromEvent(event));
      feedback.sent();
      toast("プロフィールを保存しました");
      goBack();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (found === false) {
      Alert.alert(
        "プロフィールが見つかりません",
        "リレーから今のプロフィールを読めませんでした。このまま保存すると、ここに入力した内容だけのプロフィールになります。",
        [
          { text: "やめる", style: "cancel" },
          { text: "保存する", onPress: publish },
        ],
      );
    } else publish();
  };

  return (
    <ScreenFrame>
      <PathBar path={["me.usr", "profile.edit"]} back="戻る" />
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Window title="profile.edit" status="■ kind 0" onClose={goBack}>
          {raw === null ? (
            <View className="p-[12px]">
              <Loading label="今のプロフィールを読み込み中" />
            </View>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled">
              <View className="flex-row items-center gap-[12px] px-[12px] pt-[12px]">
                {me ? <Avatar pubkey={me} size={48} border="encre" /> : null}
                <Note>公開されるプロフィールです。画像は URL で指定します（アップロードは nostr.build などで）。</Note>
              </View>
              {FIELDS.map((f) => (
                <Section key={f.key} title={f.label}>
                  {f.multiline ? (
                    <View className="min-h-[96px] flex-row gap-[6px] border-2 border-line bg-bg-lo px-[10px] py-[8px]">
                      <Txt tone="encre" accessible={false}>
                        {">"}
                      </Txt>
                      <TextInput
                        value={values[f.key] ?? ""}
                        onChangeText={(t) => set(f.key, t)}
                        placeholder={f.placeholder}
                        placeholderTextColor={colors.dim}
                        selectionColor={colors.encre}
                        accessibilityLabel={f.label}
                        multiline
                        textAlignVertical="top"
                        style={{
                          flex: 1,
                          color: colors.creme,
                          fontFamily: FONT_DOT,
                          fontSize: 14,
                          lineHeight: 22,
                          padding: 0,
                          outlineWidth: 0,
                        }}
                      />
                    </View>
                  ) : (
                    <TextField
                      value={values[f.key] ?? ""}
                      onChangeText={(t) => set(f.key, t)}
                      placeholder={f.placeholder}
                      accessibilityLabel={f.label}
                      keyboardType={f.url ? "url" : "default"}
                      autoCapitalize="none"
                    />
                  )}
                </Section>
              ))}
              <View className="flex-row justify-end p-[12px]">
                <Button
                  label={busy ? "saving…" : "署名して保存"}
                  variant="primary"
                  size="lg"
                  disabled={busy}
                  onPress={save}
                />
              </View>
            </ScrollView>
          )}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
