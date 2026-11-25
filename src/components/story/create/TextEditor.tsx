// Kemuri に置く文字を打つ（Aa）。画面いっぱいの暗い幕の上で打ち、書体・色・寄せ・地を選ぶ。「完了」で見本の上に置く（あとから指で動かす）。
// 打っている文字は、置いたときと同じ書体・色・地で見せる（theme/storyLook.ts の storyFontFamily・storyTextPaint）。
// 画面の上に重ねる形（RN の Modal にしない。iPhone で Modal の中から下のメニューを開けないため。CLAUDE.md 10-46 章）
import { useState } from "react";
import { Platform, Pressable, ScrollView, TextInput, View } from "react-native";

import { useWindowInsets } from "@/hooks/useWindowInsets";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { MAX_TEXT_CHARS, type StoryAlign, type StoryFontId, type StoryText, type StoryTextBg } from "@/nostr/storyStickers";
import { useTheme } from "@/theme/ThemeProvider";
import { STORY_FONTS, STORY_TEXT_COLORS, storyFontFamily, storyTextPaint } from "@/theme/storyLook";

export type TextDraft = Pick<StoryText, "text" | "color" | "font" | "align" | "bg">;

const ALIGNS: { id: StoryAlign; label: string }[] = [
  { id: "center", label: "中央" }, // i18n-ignore
  { id: "left", label: "左" }, // i18n-ignore
  { id: "right", label: "右" }, // i18n-ignore
];
const BGS: { id: StoryTextBg; label: string }[] = [
  { id: "none", label: "なし" }, // i18n-ignore
  { id: "solid", label: "塗る" }, // i18n-ignore
  { id: "soft", label: "うすく" }, // i18n-ignore
];

export const BLANK_TEXT: TextDraft = { text: "", color: "#ffffff", font: "rounded", align: "center", bg: "none" };

function TopButton({ label, a11y, onPress, children }: { label?: string; a11y: string; onPress: () => void; children?: React.ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      hitSlop={6}
      onPress={onPress}
      className="h-[40px] min-w-[40px] items-center justify-center rounded-full px-[12px]"
      style={{ backgroundColor: "rgba(255,255,255,0.16)" }}
    >
      {children ?? (
        <Txt maxFontSizeMultiplier={1.2} className="text-[14px] font-bold" style={{ color: "#fff" }}>
          {label}
        </Txt>
      )}
    </Pressable>
  );
}

/** initial：直す文字（新しく置くときは BLANK_TEXT）。onDone(null) は「消す」（空のまま完了） */
export function TextEditor({ initial, onDone }: { initial: TextDraft; onDone: (draft: TextDraft | null) => void }) {
  const { colors } = useTheme();
  const insets = useWindowInsets();
  const kb = useKeyboardInset();
  const [d, setD] = useState<TextDraft>(initial);
  const paint = storyTextPaint(d.color, d.bg);
  const set = (patch: Partial<TextDraft>) => {
    feedback.tap();
    setD((v) => ({ ...v, ...patch }));
  };
  const align = ALIGNS.find((a) => a.id === d.align) ?? ALIGNS[0];
  const bg = BGS.find((b) => b.id === d.bg) ?? BGS[0];
  const next = <T extends { id: string }>(list: T[], cur: T) => list[(list.indexOf(cur) + 1) % list.length];
  const done = () => {
    const text = d.text.trim();
    onDone(text ? { ...d, text } : null);
  };
  // キーボードの上に道具を置く（iPhone の useKeyboardInset はホームインジケーターの分を引いてあるので足す）
  const bottom = kb > 0 ? kb + (Platform.OS === "ios" ? insets.bottom : 0) + 8 : insets.bottom + 12;
  const size = 30;
  return (
    <View accessibilityViewIsModal style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.72)", paddingTop: insets.top + 8, paddingBottom: bottom }}>
      <View className="flex-row items-center gap-[8px] px-[12px]">
        <TopButton a11y={t("寄せ：{name}", { name: t(align.label) })} label={t(align.label)} onPress={() => set({ align: next(ALIGNS, align).id })} />
        <TopButton a11y={t("文字の地：{name}", { name: t(bg.label) })} onPress={() => set({ bg: next(BGS, bg).id })}>
          <View className="rounded-[6px] px-[6px]" style={{ backgroundColor: d.bg === "solid" ? "#fff" : d.bg === "soft" ? "rgba(0,0,0,0.5)" : "transparent", borderWidth: d.bg === "none" ? 1.5 : 0, borderColor: "#fff" }}>
            <Txt maxFontSizeMultiplier={1} className="text-[14px] font-bold" style={{ color: d.bg === "solid" ? "#111" : "#fff" }}>
              A
            </Txt>
          </View>
        </TopButton>
        <View className="flex-1" />
        <Pressable accessibilityRole="button" accessibilityLabel={t("完了")} hitSlop={8} onPress={done} className="h-[40px] items-center justify-center rounded-full bg-accent px-[18px]">
          <Txt tone="panel" maxFontSizeMultiplier={1.2} className="text-[15px] font-bold">
            {t("完了")}
          </Txt>
        </Pressable>
      </View>

      {/* 打つところ：置いたときと同じ書体・色・地 */}
      <View className="flex-1 justify-center px-[24px]">
        {/* まわりを押すと完了（打つところの上は押しても閉じない） */}
        <Pressable accessible={false} onPress={done} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
        <View style={{ alignSelf: d.align === "left" ? "flex-start" : d.align === "right" ? "flex-end" : "center", maxWidth: "100%", backgroundColor: paint.plate ?? "transparent", borderRadius: 12, paddingHorizontal: paint.plate ? 12 : 0, paddingVertical: paint.plate ? 4 : 0 }}>
          <TextInput
            value={d.text}
            onChangeText={(text) => setD((v) => ({ ...v, text }))}
            autoFocus
            multiline
            maxLength={MAX_TEXT_CHARS}
            placeholder={t("文字を打つ")}
            placeholderTextColor="rgba(255,255,255,0.6)"
            accessibilityLabel={t("置く文字")}
            underlineColorAndroid="transparent"
            selectionColor={colors.accent}
            style={{
              color: paint.ink,
              fontFamily: storyFontFamily(d.font),
              fontSize: size,
              lineHeight: Math.round(size * 1.3),
              textAlign: d.align,
              minWidth: 40,
              padding: 0,
              outlineWidth: 0, outlineStyle: "none" as never,
              ...(paint.plate ? null : { textShadowColor: "rgba(0,0,0,0.45)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 }),
            }}
          />
        </View>
      </View>

      {/* 書体 */}
      <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingBottom: 10 }}>
        {STORY_FONTS.map((f) => {
          const on = d.font === f.id;
          return (
            <Pressable
              key={f.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              aria-checked={on}
              accessibilityLabel={t("書体：{name}", { name: t(f.label) })}
              onPress={() => set({ font: f.id as StoryFontId })}
              className="h-[36px] items-center justify-center rounded-full px-[14px]"
              style={{ backgroundColor: on ? "#fff" : "rgba(255,255,255,0.16)" }}
            >
              <Txt maxFontSizeMultiplier={1.2} style={{ color: on ? "#111" : "#fff", fontFamily: storyFontFamily(f.id), fontSize: 14, fontWeight: "700" }}>
                {t(f.label)}
              </Txt>
            </Pressable>
          );
        })}
      </ScrollView>
      {/* 色 */}
      <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 10, paddingHorizontal: 12 }}>
        {STORY_TEXT_COLORS.map((c, i) => {
          const on = d.color === c;
          return (
            <Pressable
              key={c}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              aria-checked={on}
              accessibilityLabel={t("文字の色 {n}", { n: i + 1 })}
              hitSlop={4}
              onPress={() => set({ color: c })}
              style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: c, borderWidth: on ? 3 : 2, borderColor: on ? colors.accent : "#fff" }}
            />
          );
        })}
      </ScrollView>
    </View>
  );
}
