// 長い記事（NIP-23）を書く。題・見出しの画像・まとめ・本文（Markdown）・ハッシュタグ。
// 「下書きとして置く」は kind 30024、「公開する」は kind 30023（同じ d で書き直す）。本文の下に、記事の画面と同じ部品で見え方を出す。
// ?naddr= で開くと、その記事・下書きの続きを書く。新しい記事の書きかけは、この端末にも残す（戻ってしまっても消えない）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, TextInput, View, type NativeSyntheticEvent, type TextInputSelectionChangeEventData } from "react-native";

import { ArticleBody } from "@/components/article/ArticleBody";
import { Button } from "@/components/Button";
import { Icon, type IconName } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { scrollKeyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { kv } from "@/lib/kv";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { ARTICLE_DRAFT_KIND, ARTICLE_KIND, articleDraftKey, deleteArticle, MAX_BODY, MAX_SUMMARY, MAX_TITLE, parseArticle, saveArticle, splitHashtags } from "@/nostr/articles";
import { useFetchEvent } from "@/nostr/eventCache";
import { useTheme } from "@/theme/ThemeProvider";
// Amethyst・細かい動き（書く）：秘密鍵（nsec1…）を書いたまま送らない
import { stopIfSecret } from "@/lib/secretGuard";
import { isEnglish, t, tc } from "@/i18n";

type Form = { title: string; summary: string; image: string; body: string; tags: string };
const EMPTY: Form = { title: "", summary: "", image: "", body: "", tags: "" };
const localKey = articleDraftKey;

function readLocal(me: string | null): Form | null {
  if (!me) return null;
  try {
    const v = JSON.parse(kv.getItem(localKey(me)) ?? "null") as Partial<Form> | null;
    if (!v || typeof v !== "object") return null;
    const s = (x: unknown, n: number) => (typeof x === "string" ? x.slice(0, n) : "");
    const f = { title: s(v.title, MAX_TITLE), summary: s(v.summary, MAX_SUMMARY), image: s(v.image, 2048), body: s(v.body, MAX_BODY), tags: s(v.tags, 400) };
    return f.title || f.body ? f : null;
  } catch {
    return null;
  }
}

/** 本文の道具：押すと、選んでいるところに Markdown の印を入れる */
type Tool = { id: string; label: string; icon: IconName; wrap?: [string, string]; line?: string; insert?: string };
const TOOLS: Tool[] = [
  { id: "h", label: "見出し", icon: "hash", line: "## " }, // i18n-ignore（出すところで t() で訳す）
  { id: "b", label: "太字", icon: "edit", wrap: ["**", "**"] }, // i18n-ignore（出すところで t() で訳す）
  { id: "list", label: "箇条書き", icon: "list", line: "- " }, // i18n-ignore（出すところで t() で訳す）
  { id: "quote", label: "引用", icon: "quote", line: "> " }, // i18n-ignore（出すところで t() で訳す）
  { id: "code", label: "コード", icon: "server", wrap: ["`", "`"] }, // i18n-ignore（出すところで t() で訳す）
  { id: "link", label: "リンク", icon: "link", wrap: ["[", "](https://)"] }, // i18n-ignore（出すところで t() で訳す）
];

function Label({ children }: { children: string }) {
  return (
    <Txt tone="sub" className="text-[12px] font-bold">
      {children}
    </Txt>
  );
}

export default function ArticleNewScreen() {
  const { naddr } = useLocalSearchParams<{ naddr?: string }>();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const { colors } = useTheme();
  const server = usePrefs((s) => s.mediaServer);
  const loaded = useFetchEvent(typeof naddr === "string" && naddr ? naddr : false);
  // 下書きとして置いたあとの版（続けて置くと、その版を書き直す）
  const [saved, setSaved] = useState<NDKEvent | null>(null);
  const mineLoaded = loaded && loaded.pubkey === me ? loaded : null;
  const base = saved ?? mineLoaded;
  const [form, setForm] = useState<Form>(() => (naddr ? EMPTY : (readLocal(me) ?? EMPTY)));
  const [restored, setRestored] = useState(() => !naddr && !!readLocal(me));
  const [busy, setBusy] = useState<"draft" | "publish" | "image" | null>(null);
  const [focused, setFocused] = useState(false);
  const selection = useRef({ start: 0, end: 0 });
  const [touched, setTouched] = useState(false);
  const [filledFrom, setFilledFrom] = useState<string | null>(null);

  // 書き直す記事を読み込んだら、欄を埋める（読み込む前に打ち始めた文は消さない）
  if (mineLoaded && filledFrom !== mineLoaded.id && !saved) {
    setFilledFrom(mineLoaded.id);
    if (!touched) {
      const a = parseArticle(mineLoaded);
      setForm({ title: a?.title ?? "", summary: a?.summary ?? "", image: a?.image ?? "", body: mineLoaded.content, tags: (a?.hashtags ?? []).map((t) => `#${t}`).join(" ") });
    }
  }

  // 新しい記事の書きかけは、この端末にも残す（1 秒ごとにまとめて）
  useEffect(() => {
    if (naddr || base || !me) return;
    const t = setTimeout(() => {
      if (form.title || form.body) kv.setItem(localKey(me), JSON.stringify(form));
      else kv.removeItem(localKey(me));
    }, 1000);
    return () => clearTimeout(t);
  }, [form, naddr, base, me]);

  const set = (k: keyof Form) => (v: string) => {
    setTouched(true);
    setForm((f) => ({ ...f, [k]: v }));
  };
  const preview = useDeferredValue(form.body);

  const applyTool = (tool: Tool) => {
    feedback.tap();
    setTouched(true);
    setForm((f) => {
      const { start, end } = selection.current;
      const s = Math.min(start, f.body.length);
      const e = Math.min(Math.max(end, s), f.body.length);
      let body = f.body;
      if (tool.wrap) body = `${body.slice(0, s)}${tool.wrap[0]}${body.slice(s, e) || tool.label}${tool.wrap[1]}${body.slice(e)}`;
      else if (tool.line) {
        const lineStart = body.lastIndexOf("\n", s - 1) + 1;
        body = `${body.slice(0, lineStart)}${tool.line}${body.slice(lineStart)}`;
      } else if (tool.insert) body = `${body.slice(0, s)}${tool.insert}${body.slice(e)}`;
      return { ...f, body };
    });
  };

  const pickImage = async (into: "cover" | "body") => {
    if (!canSign) return explainReadonly();
    try {
      const picked = await pickMedia();
      if (!picked[0]) return;
      setBusy("image");
      const up = await uploadMedia(picked[0], server);
      setTouched(true);
      if (into === "cover") setForm((f) => ({ ...f, image: up.url }));
      else {
        const { start } = selection.current;
        setForm((f) => {
          const s = Math.min(start, f.body.length);
          return { ...f, body: `${f.body.slice(0, s)}\n\n![](${up.url})\n\n${f.body.slice(s)}` };
        });
      }
      feedback.tap();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const save = async (mode: "draft" | "publish") => {
    if (!canSign) return explainReadonly();
    if (busy) return;
    // 秘密鍵（nsec1…）が入っていたら置かずに、わけを出す（Amethyst・細かい動き（書く））
    if (stopIfSecret(form.title, form.summary, form.body)) return;
    setBusy(mode);
    feedback.press();
    try {
      const ev = await saveArticle(
        { d: base?.tagValue("d"), title: form.title, summary: form.summary, image: form.image || undefined, content: form.body, hashtags: splitHashtags(form.tags) },
        mode,
        base,
      );
      feedback.sent();
      if (me && !naddr) kv.removeItem(localKey(me));
      if (mode === "draft") {
        setSaved(ev);
        toast(t("下書きを置きました"));
        setBusy(null);
      } else {
        toast(base?.kind === ARTICLE_KIND ? t("記事を書き直しました") : t("記事を公開しました"));
        const a = parseArticle(ev);
        if (a) router.replace(`/article/${a.naddr}`);
        else goBack();
      }
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
      setBusy(null);
    }
  };

  const remove = () => {
    if (!base) return;
    Alert.alert(base.kind === ARTICLE_DRAFT_KIND ? t("この下書きを消しますか？") : t("この記事を取り消しますか？"), t("リレーによっては消えないこともあります"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: base.kind === ARTICLE_DRAFT_KIND ? t("消す") : tc("article", "取り消す"),
        style: "destructive",
        onPress: () => {
          deleteArticle(base)
            .then(() => {
              toast(base.kind === ARTICLE_DRAFT_KIND ? t("下書きを消しました") : t("記事を取り消しました"));
              router.replace("/articles");
            })
            .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
        },
      },
    ]);
  };

  const waiting = !!naddr && loaded === undefined;
  const published = base?.kind === ARTICLE_KIND;

  return (
    <ScreenFrame>
      <Stack.Screen options={{ gestureEnabled: !busy }} />
      <KeyboardAvoidingView className="flex-1" behavior={scrollKeyboardAvoidBehavior}>
        <Window title={base ? (published ? t("記事を書き直す") : t("下書きの続き")) : t("記事を書く")} status={t("長い記事（NIP-23・Markdown）")} onClose={goBack}>
          {waiting ? (
            <View className="items-center p-[24px]">
              <ActivityIndicator color={colors.accent} />
            </View>
          ) : naddr && loaded && loaded.pubkey !== me ? (
            <Txt tone="sub" className="p-[16px] text-[13px]">
              {t("自分の記事だけ書き直せます")}
            </Txt>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 60 }}>
              {restored ? (
                <View className="flex-row items-center gap-[8px] rounded-[14px] bg-soft px-[12px] py-[8px]">
                  <Icon name="clock" size={14} tone="accent" />
                  <Txt className="flex-1 text-[12.5px]">{t("この端末に残っていた書きかけを戻しました")}</Txt>
                  <Button
                    size="sm"
                    label={t("消す")}
                    onPress={() => {
                      setTouched(true);
                      setForm(EMPTY);
                      setRestored(false);
                      if (me) kv.removeItem(localKey(me));
                    }}
                  />
                </View>
              ) : null}
              <View className="gap-[6px]">
                <Label>{t("題")}</Label>
                <TextField value={form.title} onChangeText={set("title")} placeholder={t("例：はじめての Nostr ノード")} accessibilityLabel={t("記事の題")} maxLength={MAX_TITLE} />
              </View>
              <View className="gap-[6px]">
                <Label>{t("見出しの画像（なくてもよい）")}</Label>
                {form.image ? (
                  <View className="overflow-hidden rounded-[14px] border border-line">
                    <Image source={{ uri: form.image }} style={{ width: "100%", aspectRatio: 2.2 }} contentFit="cover" />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("見出しの画像を外す")}
                      onPress={() => set("image")("")}
                      className="absolute right-[8px] top-[8px] h-[30px] w-[30px] items-center justify-center rounded-full bg-panel"
                    >
                      <Icon name="close" size={15} tone="fg" />
                    </Pressable>
                  </View>
                ) : (
                  <View className="flex-row">
                    <Button size="sm" icon="image-plus" label={busy === "image" ? t("置いています…") : t("画像を選ぶ")} disabled={busy === "image"} onPress={() => void pickImage("cover")} />
                  </View>
                )}
              </View>
              <View className="gap-[6px]">
                <Label>{t("まとめ（一覧に出る短い説明）")}</Label>
                <TextField value={form.summary} onChangeText={set("summary")} placeholder={t("どんな記事か、ひとことで")} accessibilityLabel={t("記事のまとめ")} multiline maxLength={MAX_SUMMARY} />
              </View>
              <View className="gap-[6px]">
                <View className="flex-row items-center">
                  <Label>{t("本文（Markdown）")}</Label>
                  <View className="flex-1" />
                  <Txt tone="sub" className="text-[11px]">
                    {t("{n} 文字", { n: form.body.length.toLocaleString(isEnglish() ? "en-US" : "ja-JP") })}
                  </Txt>
                </View>
                <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6 }}>
                  {TOOLS.map((tool) => (
                    <Pressable
                      key={tool.id}
                      accessibilityRole="button"
                      accessibilityLabel={t("本文に{tool}を入れる", { tool: t(tool.label) })}
                      onPress={() => applyTool(tool)}
                      hitSlop={4}
                      className="h-[32px] flex-row items-center gap-[4px] rounded-full bg-chip px-[10px]"
                    >
                      <Icon name={tool.icon} size={14} tone="fg" />
                      <Txt className="text-[12px] font-bold">{t(tool.label)}</Txt>
                    </Pressable>
                  ))}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("本文に画像を入れる")}
                    onPress={() => void pickImage("body")}
                    hitSlop={4}
                    className="h-[32px] flex-row items-center gap-[4px] rounded-full bg-chip px-[10px]"
                  >
                    <Icon name="image" size={14} tone="fg" />
                    <Txt className="text-[12px] font-bold">{t("画像")}</Txt>
                  </Pressable>
                </ScrollView>
                <TextInput
                  value={form.body}
                  onChangeText={set("body")}
                  onSelectionChange={(e: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => {
                    selection.current = e.nativeEvent.selection;
                  }}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  placeholder={t("## 見出し\n\n本文を書きます。**太字**・[リンク](https://…)・- 箇条書き が使えます")}
                  placeholderTextColor={colors.sub}
                  accessibilityLabel={t("記事の本文")}
                  multiline
                  maxLength={MAX_BODY}
                  textAlignVertical="top"
                  underlineColorAndroid="transparent"
                  autoCorrect={false}
                  className="min-h-[260px] rounded-[14px] px-[14px] py-[12px] text-[15px] leading-[23px]"
                  style={{ color: colors.fg, backgroundColor: focused ? colors.panel : colors.chip, borderWidth: 1.5, borderColor: focused ? colors.accent : "transparent", outlineStyle: "none" } as object}
                />
              </View>
              <View className="gap-[6px]">
                <Label>{t("ハッシュタグ（なくてもよい）")}</Label>
                <TextField value={form.tags} onChangeText={set("tags")} placeholder={t("#nostr #日記")} accessibilityLabel={t("記事のハッシュタグ")} maxLength={400} />
              </View>
              <View className="flex-row flex-wrap gap-[8px]">
                <Button label={busy === "draft" ? t("置いています…") : t("下書きとして置く")} icon="draft" disabled={!!busy} onPress={() => void save("draft")} />
                <Button
                  label={busy === "publish" ? t("公開しています…") : published ? t("書き直して公開") : t("公開する")}
                  icon="send"
                  variant="primary"
                  disabled={!!busy}
                  onPress={() => void save("publish")}
                />
              </View>
              <Txt tone="sub" className="text-[11.5px] leading-[17px]">
                {t("下書きはリレーに置かれ、公開の一覧には出ませんが、だれでも読める形です（暗号化はしていません）。公開した記事は、同じ記事として何度でも書き直せます")}
              </Txt>
              {base ? (
                <View className="flex-row">
                  <Button size="sm" icon="trash" label={base.kind === ARTICLE_DRAFT_KIND ? t("この下書きを消す") : t("この記事を取り消す")} onPress={remove} />
                </View>
              ) : null}
              <View className="gap-[8px] pt-[6px]">
                <View className="flex-row items-center gap-[6px]">
                  <Icon name="eye" size={14} tone="sub" />
                  <Label>{t("見え方（記事の画面と同じ）")}</Label>
                </View>
                <View className="gap-[10px] rounded-[16px] border border-line bg-panel p-[12px]" accessibilityLabel={t("記事の見え方の見本")}>
                  {form.image ? <Image source={{ uri: form.image }} style={{ width: "100%", aspectRatio: 2.2, borderRadius: 10 }} contentFit="cover" /> : null}
                  <Txt className="text-[22px] leading-[30px]">{form.title || t("（題）")}</Txt>
                  {form.summary ? (
                    <Txt tone="sub" className="text-[13px] leading-[20px]">
                      {form.summary}
                    </Txt>
                  ) : null}
                  {preview.trim() ? (
                    <ArticleBody content={preview} tags={[]} />
                  ) : (
                    <Txt tone="sub" className="text-[12.5px]">
                      {t("本文を書くと、ここに見え方が出ます")}
                    </Txt>
                  )}
                </View>
              </View>
            </ScrollView>
          )}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
