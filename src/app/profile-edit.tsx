import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, profileFromEvent } from "@nostr-dev-kit/ndk";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, ScrollView, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Note, Section } from "@/components/settings/parts";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadMedia } from "@/lib/upload";
import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { signAndPublishReplaceable } from "@/nostr/signers";
import { useTheme } from "@/theme/ThemeProvider";

const FETCH_TIMEOUT_MS = 8000;

type Field = {
  key: string;
  label: string;
  placeholder: string;
  multiline?: boolean;
  /** URL のキーボード */
  url?: boolean;
  /** name@domain の形（メールアドレスのキーボード） */
  email?: boolean;
  /** 保存の前に https:// で始まるか確かめる（画像は http や相対パスだと表示できない） */
  https?: boolean;
};

const FIELDS: Field[] = [
  { key: "display_name", label: "表示名", placeholder: "ましゅ〜" },
  { key: "name", label: "ユーザー名", placeholder: "mashu" },
  { key: "about", label: "自己紹介", placeholder: "自己紹介", multiline: true },
  { key: "picture", label: "アイコン画像の URL", placeholder: "https://…", url: true, https: true },
  { key: "banner", label: "バナー画像の URL", placeholder: "https://…", url: true, https: true },
  { key: "website", label: "Web サイト", placeholder: "https://…", url: true },
  { key: "nip05", label: "NIP-05", placeholder: "name@example.com", email: true },
  { key: "lud16", label: "ライトニングアドレス", placeholder: "name@wallet.example", email: true },
];

/** 文字を大きくする設定でも、入力欄の文字はこれ以上大きくしない（欄からはみ出さないように） */
const INPUT_MAX_SCALE = 1.3;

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
  // 開いたときの値（閉じるときに、変えたまま保存していないかを見る）
  const [initial, setInitial] = useState<Record<string, string>>({});
  // 保存の前に見つけた入力の間違い（項目ごと）
  const [errors, setErrors] = useState<Record<string, string>>({});
  // 自己紹介の欄を打っているあいだは、縁をオレンジにする
  const [aboutFocused, setAboutFocused] = useState(false);

  const fetchLatest = async (): Promise<{
    content: Record<string, unknown>;
    tags: string[][];
    exists: boolean;
    createdAt?: number;
  }> => {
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
      return { content: JSON.parse(event.content) as Record<string, unknown>, tags: event.tags, exists: true, createdAt: event.created_at };
    } catch {
      return { content: {}, tags: event.tags, exists: true, createdAt: event.created_at };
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
        setInitial(v);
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
    if (errors[key]) setErrors((e) => ({ ...e, [key]: "" }));
  };

  const dirty = FIELDS.some((f) => (values[f.key] ?? "").trim() !== (initial[f.key] ?? "").trim());

  /** 変えたまま閉じようとしたら確かめる */
  const close = () => {
    if (!dirty || busy) return goBack();
    Alert.alert("変更を保存していません", "このまま閉じると、入力した内容は消えます。", [
      { text: "やめる", style: "cancel" },
      { text: "閉じる", style: "destructive", onPress: goBack },
    ]);
  };

  /** 保存の前の確認：画像の URL は https:// で始まっているか */
  const validate = (): boolean => {
    const next: Record<string, string> = {};
    for (const f of FIELDS) {
      const value = (values[f.key] ?? "").trim();
      if (f.https && value && !/^https:\/\//i.test(value)) next[f.key] = "https:// から始まる URL を入力してください";
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  // アイコン・バナーは写真を選んで、自分の Blossom サーバーへ上げることもできる
  const mediaServer = usePrefs((s) => s.mediaServer);
  const [uploading, setUploading] = useState<string | null>(null);
  const upload = async (key: string) => {
    try {
      const picked = (await pickMedia()).find((m) => m.mime.startsWith("image/"));
      if (!picked) return;
      setUploading(key);
      const up = await uploadMedia(picked, mediaServer);
      set(key, up.url);
      feedback.sent();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setUploading(null);
    }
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
      await signAndPublishReplaceable(event, (latest?.exists ? (latest.createdAt ?? 0) : 0) + 1);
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
    if (!validate()) {
      feedback.error();
      return;
    }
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
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window title="プロフィールを編集" onClose={close}>
          {raw === null ? (
            <View className="p-[12px]">
              <Loading label="今のプロフィールを読み込み中" />
            </View>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled">
              <View className="flex-row items-center gap-[12px] px-[12px] pt-[12px]">
                {me ? <Avatar pubkey={me} size={48} border="accent" /> : null}
                <Note>公開されるプロフィールです。画像は URL を入れるか、「写真を選ぶ」で上げられます（上げ先は設定の画像サーバー）。</Note>
              </View>
              {FIELDS.map((f) => (
                <Section key={f.key} title={f.label}>
                  {f.multiline ? (
                    <View
                      className="min-h-[96px] flex-row rounded-[14px] px-[14px] py-[10px]"
                      style={{
                        // 打っているあいだは、投稿画面と同じ淡いオレンジの縁（ブラウザの黒い枠は出さない）
                        backgroundColor: aboutFocused ? colors.panel : colors.chip,
                        borderWidth: 1.5,
                        borderColor: aboutFocused ? colors.accent : "transparent",
                      }}
                    >
                      <TextInput
                        underlineColorAndroid="transparent"
                        value={values[f.key] ?? ""}
                        onChangeText={(t) => set(f.key, t)}
                        placeholder={f.placeholder}
                        placeholderTextColor={colors.sub}
                        selectionColor={colors.accent}
                        accessibilityLabel={f.label}
                        maxFontSizeMultiplier={INPUT_MAX_SCALE}
                        multiline
                        textAlignVertical="top"
                        onFocus={() => setAboutFocused(true)}
                        onBlur={() => setAboutFocused(false)}
                        style={{
                          flex: 1,
                          color: colors.fg,
                          fontSize: 14,
                          lineHeight: 22,
                          padding: 0,
                          outlineWidth: 0,
                          outlineStyle: "none" as never,
                        }}
                      />
                    </View>
                  ) : (
                    <View className="gap-[6px]">
                      <TextField
                        value={values[f.key] ?? ""}
                        onChangeText={(t) => set(f.key, t)}
                        placeholder={f.placeholder}
                        accessibilityLabel={f.label}
                        keyboardType={f.url ? "url" : f.email ? "email-address" : "default"}
                        autoCapitalize="none"
                        maxFontSizeMultiplier={INPUT_MAX_SCALE}
                      />
                      {errors[f.key] ? (
                        <Txt tone="hot" className="text-[12px]" accessibilityLiveRegion="polite">
                          {errors[f.key]}
                        </Txt>
                      ) : null}
                      {f.key === "picture" || f.key === "banner" ? (
                        <View className="flex-row">
                          <Button
                            size="sm"
                            icon="image-plus"
                            label={uploading === f.key ? "上げています…" : "写真を選ぶ"}
                            disabled={uploading !== null}
                            onPress={() => upload(f.key)}
                          />
                        </View>
                      ) : null}
                    </View>
                  )}
                </Section>
              ))}
              <View className="flex-row justify-end p-[12px]">
                <Button
                  label={busy ? "保存しています…" : "署名して保存"}
                  variant="primary"
                  size="lg"
                  disabled={busy || uploading !== null}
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
