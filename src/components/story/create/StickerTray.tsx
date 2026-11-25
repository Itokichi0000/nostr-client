// Kemuri に置くステッカーの棚。下から出る板の上で種類を選び、中身（質問・選択肢など）を書いて「置く」。
// 置いたものは見本の上で指で動かせる（DragItem）。メンションは人を選ぶ画面（親が開く）。
// 書けるかどうかは、上げるときと同じ確かめ（nostr/storyStickers.ts の stickerTag）を通す
import { useState } from "react";
import { Platform, Pressable, ScrollView, TextInput, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useWindowInsets } from "@/hooks/useWindowInsets";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { DEFAULT_SCALE, STICKER_LIMITS, stickerTag, type StickerType, type StorySticker } from "@/nostr/storyStickers";
import { useTheme } from "@/theme/ThemeProvider";
import { COUNTDOWN_PRESETS, endsAtAfter } from "./storyEditMath";

/** 位置を決める前のステッカー（id・位置・大きさは親が付ける） */
export type StickerDraft = StorySticker extends infer S ? (S extends StorySticker ? Omit<S, "id" | "x" | "y" | "scale"> : never) : never;

const KINDS: { type: StickerType; label: string; emoji: string }[] = [
  { type: "poll", label: "投票", emoji: "📊" }, // i18n-ignore
  { type: "question", label: "質問", emoji: "💬" }, // i18n-ignore
  { type: "quiz", label: "クイズ", emoji: "🧠" }, // i18n-ignore
  { type: "slider", label: "絵文字スライダー", emoji: "😍" }, // i18n-ignore
  { type: "countdown", label: "カウントダウン", emoji: "⏳" }, // i18n-ignore
  { type: "mention", label: "メンション", emoji: "@" }, // i18n-ignore
  { type: "link", label: "リンク", emoji: "🔗" }, // i18n-ignore
  { type: "addyours", label: "あなたも", emoji: "🔥" }, // i18n-ignore
];

const SLIDER_EMOJIS = ["😍", "🔥", "😂", "😮", "👏", "💯", "🥺", "⚡"];

function hoursLabel(h: number): string {
  if (h < 24) return t("{n} 時間後", { n: h });
  return t("{n} 日後", { n: Math.round(h / 24) });
}

function Field({ label, value, onChange, max, placeholder, keyboard }: { label: string; value: string; onChange: (v: string) => void; max: number; placeholder?: string; keyboard?: "url" }) {
  const { colors } = useTheme();
  return (
    <TextInput
      value={value}
      onChangeText={onChange}
      maxLength={max}
      placeholder={placeholder ?? label}
      placeholderTextColor={colors.sub}
      accessibilityLabel={label}
      underlineColorAndroid="transparent"
      autoCapitalize={keyboard === "url" ? "none" : undefined}
      autoCorrect={keyboard === "url" ? false : undefined}
      keyboardType={keyboard === "url" ? "url" : undefined}
      className="min-h-[44px] rounded-[12px] bg-chip px-[12px] text-[15px] text-fg"
      style={{ outlineWidth: 0, outlineStyle: "none" as never, color: colors.fg }}
    />
  );
}

/** 選んだステッカーの中身を書く。書けたら StickerDraft、まだなら null */
function useForm(type: StickerType) {
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState<string[]>(["", ""]);
  const [correct, setCorrect] = useState(0);
  const [emoji, setEmoji] = useState(SLIDER_EMOJIS[0]);
  const [hours, setHours] = useState<number>(24);
  const [url, setUrl] = useState("https://");
  const [label, setLabel] = useState("");
  const trimmed = opts.map((o) => o.trim());
  const draft = ((): StickerDraft | null => {
    switch (type) {
      case "poll":
        return { type, question: q.trim(), options: trimmed };
      case "quiz":
        return { type, question: q.trim(), options: trimmed, correct: Math.min(correct, trimmed.length - 1) };
      case "question":
        return { type, prompt: q.trim() };
      case "slider":
        return { type, emoji, prompt: q.trim() };
      case "countdown":
        // 時刻は「置く」を押したときに決める（描くあいだに時計を読まない）
        return { type, title: q.trim(), endsAt: hours * 3600 };
      case "link":
        return { type, url: url.trim(), label: label.trim() };
      case "addyours":
        return { type, prompt: q.trim() };
      case "mention":
        return null;
    }
  })();
  const ok = !!draft && !!stickerTag({ ...draft, id: "Check000", x: 500, y: 500, scale: DEFAULT_SCALE } as StorySticker);
  return { q, setQ, opts, setOpts, correct, setCorrect, emoji, setEmoji, hours, setHours, url, setUrl, label, setLabel, draft: ok ? draft : null };
}

function Form({ type, onPlace, onBack }: { type: StickerType; onPlace: (d: StickerDraft) => void; onBack: () => void }) {
  const { colors } = useTheme();
  const f = useForm(type);
  const kind = KINDS.find((k) => k.type === type)!;
  const qLabel =
    type === "poll" ? t("投票の質問") : type === "quiz" ? t("クイズの質問") : type === "countdown" ? t("カウントダウンの題") : type === "addyours" ? t("お題") : t("問いかけ");
  const qMax = type === "countdown" ? STICKER_LIMITS.title : type === "poll" || type === "quiz" ? STICKER_LIMITS.question : STICKER_LIMITS.prompt;
  const choice = (on: boolean) => `h-[34px] items-center justify-center rounded-full px-[12px] ${on ? "bg-accent" : "bg-chip"}`;
  return (
    <View className="gap-[10px]">
      <View className="flex-row items-center gap-[8px]">
        <Pressable accessibilityRole="button" accessibilityLabel={t("ステッカーの棚に戻る")} hitSlop={8} onPress={onBack} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip">
          <Icon name="chevron-left" size={18} tone="fg" />
        </Pressable>
        <Txt className="flex-1 text-[15px] font-bold">{`${kind.emoji} ${t(kind.label)}`}</Txt>
      </View>
      {type !== "link" ? <Field label={qLabel} value={f.q} onChange={f.setQ} max={qMax} /> : null}
      {type === "poll" || type === "quiz" ? (
        <View className="gap-[8px]">
          {f.opts.map((o, i) => (
            <View key={i} className="flex-row items-center gap-[8px]">
              {type === "quiz" ? (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: f.correct === i }}
                  aria-checked={f.correct === i}
                  accessibilityLabel={t("正解：選択肢 {n}", { n: i + 1 })}
                  hitSlop={6}
                  onPress={() => f.setCorrect(i)}
                  style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: f.correct === i ? colors.accent : colors.sub, backgroundColor: f.correct === i ? colors.accent : "transparent", alignItems: "center", justifyContent: "center" }}
                >
                  {f.correct === i ? <Icon name="check" size={13} tone="panel" weight={2.8} /> : null}
                </Pressable>
              ) : null}
              <View className="flex-1">
                <Field label={t("選択肢 {n}", { n: i + 1 })} value={o} onChange={(v) => f.setOpts(f.opts.map((x, k) => (k === i ? v : x)))} max={STICKER_LIMITS.option} />
              </View>
              {f.opts.length > 2 ? (
                <Pressable accessibilityRole="button" accessibilityLabel={t("選択肢 {n} を外す", { n: i + 1 })} hitSlop={8} onPress={() => f.setOpts(f.opts.filter((_, k) => k !== i))}>
                  <Icon name="close" size={16} tone="sub" />
                </Pressable>
              ) : null}
            </View>
          ))}
          {f.opts.length < 4 ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("選択肢を足す")} onPress={() => f.setOpts([...f.opts, ""])} className="min-h-[34px] flex-row items-center gap-[6px] self-start">
              <Icon name="plus" size={15} tone="accent" />
              <Txt tone="accent" className="text-[13px] font-bold">
                {t("選択肢を足す")}
              </Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {type === "slider" ? (
        <View className="flex-row flex-wrap gap-[8px]">
          {SLIDER_EMOJIS.map((e) => (
            <Pressable key={e} accessibilityRole="radio" accessibilityState={{ checked: f.emoji === e }} aria-checked={f.emoji === e} accessibilityLabel={t("絵文字：{e}", { e })} onPress={() => f.setEmoji(e)} className={choice(f.emoji === e)}>
              <Txt maxFontSizeMultiplier={1} className="text-[18px]">
                {e}
              </Txt>
            </Pressable>
          ))}
        </View>
      ) : null}
      {type === "countdown" ? (
        <View className="flex-row flex-wrap gap-[8px]">
          {COUNTDOWN_PRESETS.map((h) => (
            <Pressable key={h} accessibilityRole="radio" accessibilityState={{ checked: f.hours === h }} aria-checked={f.hours === h} accessibilityLabel={t("終わる時刻：{when}", { when: hoursLabel(h) })} onPress={() => f.setHours(h)} className={choice(f.hours === h)}>
              <Txt tone={f.hours === h ? "panel" : "fg"} className="text-[13px] font-bold">
                {hoursLabel(h)}
              </Txt>
            </Pressable>
          ))}
        </View>
      ) : null}
      {type === "link" ? (
        <>
          <Field label={t("リンクの URL")} value={f.url} onChange={f.setUrl} max={STICKER_LIMITS.url} keyboard="url" />
          <Field label={t("見せる文字")} placeholder={t("見せる文字（なくてもよい）")} value={f.label} onChange={f.setLabel} max={STICKER_LIMITS.label} />
        </>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("このステッカーを置く")}
        onPress={() => {
          if (!f.draft) {
            feedback.error();
            return;
          }
          feedback.pop();
          onPlace(f.draft.type === "countdown" ? { ...f.draft, endsAt: endsAtAfter(Math.floor(Date.now() / 1000), f.hours) } : f.draft);
        }}
        className={`h-[46px] items-center justify-center rounded-full ${f.draft ? "bg-accent" : "bg-chip"}`}
      >
        <Txt tone={f.draft ? "panel" : "sub"} className="text-[15px] font-bold">
          {f.draft ? t("置く") : type === "link" ? t("https の URL を書いてください") : type === "poll" || type === "quiz" ? t("質問と選択肢を書いてください") : t("文字を書いてください")}
        </Txt>
      </Pressable>
    </View>
  );
}

/**
 * ステッカーの棚（下から出る板）。onMention はメンションを選んだとき（親が人を選ぶ画面を開く）。
 * hide：使えない種類（封をする Kemuri のメンションなど）
 */
export function StickerTray({ onPlace, onMention, onClose, hide = [] }: { onPlace: (d: StickerDraft) => void; onMention: () => void; onClose: () => void; hide?: StickerType[] }) {
  const insets = useWindowInsets();
  const kb = useKeyboardInset();
  const [type, setType] = useState<StickerType | null>(null);
  const bottom = kb > 0 ? kb + (Platform.OS === "ios" ? insets.bottom : 0) : insets.bottom;
  return (
    <View accessibilityViewIsModal style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("ステッカーの棚を閉じる")} onPress={onClose} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.45)" }} />
      <View className="absolute left-0 right-0 rounded-t-[24px] bg-panel" style={{ bottom: 0, paddingBottom: bottom + 12, maxHeight: "86%" }}>
        <View className="items-center py-[8px]">
          <View className="h-[5px] w-[40px] rounded-full bg-line" />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 4 }} style={{ flexGrow: 0 }}>
          {type ? (
            <Form key={type} type={type} onPlace={onPlace} onBack={() => setType(null)} />
          ) : (
            <View className="gap-[10px]">
              <Txt className="text-[15px] font-bold">{t("ステッカー")}</Txt>
              <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                {KINDS.filter((k) => !hide.includes(k.type)).map((k) => (
                  <Pressable
                    key={k.type}
                    accessibilityRole="button"
                    accessibilityLabel={t("{name}のステッカー", { name: t(k.label) })}
                    onPress={() => {
                      feedback.tap();
                      if (k.type === "mention") onMention();
                      else setType(k.type);
                    }}
                    className="items-center justify-center gap-[4px] rounded-[16px] bg-chip"
                    style={{ width: "30.5%", minHeight: 76, paddingVertical: 10, paddingHorizontal: 6 }}
                  >
                    <Txt maxFontSizeMultiplier={1} className="text-[24px]">
                      {k.emoji}
                    </Txt>
                    <Txt maxFontSizeMultiplier={1.2} numberOfLines={2} className="text-center text-[12px] font-bold">
                      {t(k.label)}
                    </Txt>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );
}
