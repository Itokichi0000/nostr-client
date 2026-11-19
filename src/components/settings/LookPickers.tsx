// 設定 → 色と投稿の見た目（/look）の選び方：着せ替え（見本の絵から選ぶ）・明るさ・メインの色・線の太さ・カードの色。
// 着せ替えは theme/skins.ts。選ぶとホーム・タブバー・メニュー・投稿が全部変わる（10-91 章）
import { Pressable, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { SKINS, skinOf, type Skin, type SkinCard, type SkinLine } from "@/theme/skins";
import { SkinScope, useSkin, useTheme } from "@/theme/ThemeProvider";
import { ACCENTS, mixColor, THEME_MODES, type AccentPref, type ThemeMode } from "@/theme/themes";
import { Icon } from "../icons/Icon";
import { MOTION, Squish } from "../motion";
import { Txt } from "../Txt";
import { ChoiceRow } from "./parts";
import { DEFAULT_UI_STYLE, DESIGN_UI_STYLE, UI_AREAS, type UiChoice } from "@/theme/uiStyle";
import { t } from "@/i18n";

/** 設定の一覧に出す、いまのデザインの名前 */
export function useLookName(): string {
  const id = usePrefs((s) => s.skin);
  return t(skinOf(id).label);
}

/** 見出し（選び方のまとまりの名前） */
export function SectionHead({ title, icon }: { title: string; icon: Parameters<typeof Icon>[0]["name"] }) {
  return (
    <View className="flex-row items-center gap-[8px] px-[16px] pb-[8px] pt-[16px]">
      <Icon name={icon} size={17} tone="accent" weight={2.3} />
      <Txt round accessibilityRole="header" className="text-[15px]">
        {title}
      </Txt>
    </View>
  );
}

/** 着せ替えの見本の絵：ロゴの札・フィードの札・投稿のカード 1 枚（ボタンとスタンプの札つき） */
function SkinThumb({ skin }: { skin: Skin }) {
  return (
    <SkinScope skin={skin} style={{ height: 150, borderRadius: 12, overflow: "hidden" }}>
      <ThumbBody />
    </SkinScope>
  );
}

function ThumbBody() {
  const { colors } = useTheme();
  const { skin, pop, line, chipLine, personCards } = useSkin();
  const cardBg = personCards ? skin.cardColors[0] : colors.panel;
  const border = pop ? { borderWidth: chipLine, borderColor: skin.ink } : null;
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.page,
        padding: 9,
        gap: 7,
        experimental_backgroundImage: skin.grid ? `linear-gradient(${mixColor(colors.page, "#7da7d9", 0.18)} 1px, transparent 1px), linear-gradient(90deg, ${mixColor(colors.page, "#7da7d9", 0.18)} 1px, transparent 1px)` : undefined,
        experimental_backgroundSize: skin.grid ? "12px 12px" : undefined,
      }}
    >
      <View className="flex-row items-center gap-[5px]">
        <View style={[{ height: 18, paddingHorizontal: 7, borderRadius: pop ? 6 : 9, backgroundColor: skin.hi.logo, justifyContent: "center" }, border]}>
          <Txt round maxFontSizeMultiplier={1} style={{ fontSize: 10, color: skin.hi.logoText }}>
            Noroshi
          </Txt>
        </View>
        <View style={{ flex: 1 }} />
        <View style={[{ width: 18, height: 18, borderRadius: 9, backgroundColor: colors.panel }, border]} />
      </View>
      <View className="flex-row gap-[4px]">
        {[0, 1, 2].map((i) => (
          <View key={i} style={[{ width: i === 0 ? 30 : 24, height: 12, borderRadius: 6, backgroundColor: i === 0 ? (pop ? skin.hi.tab : colors.accent) : colors.panel }, border]} />
        ))}
      </View>
      <View style={{ marginRight: pop ? skin.shadow * 0.6 : 0, transform: skin.tilt ? [{ rotate: "-1.2deg" }] : undefined }}>
        {pop ? <View style={{ position: "absolute", left: skin.shadow * 0.6, top: skin.shadow * 0.6, right: -skin.shadow * 0.6, bottom: -skin.shadow * 0.6, borderRadius: skin.radius * 0.6, backgroundColor: skin.shadowColors[0] }} /> : null}
        <View
          style={
            pop
              ? { borderRadius: skin.radius * 0.6, borderWidth: Math.max(1.5, line * 0.7), borderColor: skin.ink, backgroundColor: cardBg, padding: 7, gap: 5 }
              : { borderRadius: 14, borderWidth: 1.5, borderColor: mixColor(colors.panel, "#ff8fab", 0.3), borderBottomWidth: 3.5, borderBottomColor: mixColor(colors.panel, "#ff8fab", 0.6), backgroundColor: colors.panel, padding: 7, gap: 5 }
          }
        >
          <View className="flex-row items-center gap-[5px]">
            <View style={[{ width: 16, height: 16, borderRadius: 8, backgroundColor: skin.hi.story[1] }, border]} />
            <View style={{ width: 34, height: 5, borderRadius: 3, backgroundColor: personCards ? "#16131c" : colors.fg, opacity: 0.75 }} />
          </View>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: personCards ? "#16131c" : colors.sub, opacity: 0.45 }} />
          <View style={{ width: "70%", height: 4, borderRadius: 2, backgroundColor: personCards ? "#16131c" : colors.sub, opacity: 0.45 }} />
          <View className="flex-row gap-[4px] pt-[2px]">
            {[skin.hi.reply, skin.hi.like, colors.panel].map((c, i) =>
              pop ? (
                <View key={i} style={{ width: 20, height: 12, borderRadius: 4, borderWidth: 1.5, borderColor: skin.ink, backgroundColor: i === 1 ? c : colors.panel }} />
              ) : (
                <View key={i} style={{ width: 20, height: 12, borderRadius: 6, backgroundColor: i === 1 ? "#ff5268" : mixColor(colors.panel, c, 0.4), borderBottomWidth: 2, borderBottomColor: mixColor(colors.panel, c, 0.7) }} />
              ),
            )}
          </View>
        </View>
      </View>
    </View>
  );
}

/** 着せ替えを見本の絵で選ぶ（2 列） */
export function SkinGallery() {
  const value = usePrefs((s) => s.skin);
  const { colors } = useTheme();
  return (
    <View className="flex-row flex-wrap px-[12px]" style={{ gap: 10 }}>
      {SKINS.map((s) => {
        const on = s.id === value;
        return (
          <Squish
            key={s.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, checked: on }}
            aria-checked={on}
            accessibilityLabel={t("デザイン：{name}", { name: t(s.label) })}
            accessibilityHint={t(s.hint)}
            onPress={() => {
              if (!on) feedback.tap();
              usePrefs.getState().setSkin(s.id);
            }}
            to={MOTION.press}
            style={{ width: "48%", flexGrow: 1 }}
            faceStyle={{ borderRadius: 16, padding: 6, gap: 6, backgroundColor: colors.panel, borderWidth: on ? 3 : 1.5, borderColor: on ? colors.accent : colors.line }}
          >
            <SkinThumb skin={s} />
            <View className="flex-row items-center gap-[6px] px-[2px] pb-[2px]">
              <View className="flex-1" style={{ minWidth: 0 }}>
                <Txt round className="text-[14px]" numberOfLines={1}>
                  {t(s.label)}
                </Txt>
                <Txt tone="sub" className="text-[11px] leading-[15px]" numberOfLines={2}>
                  {t(s.hint)}
                </Txt>
              </View>
              {on ? (
                <View className="h-[24px] w-[24px] items-center justify-center rounded-full bg-accent">
                  <Icon name="check" size={14} tone="panel" weight={3} />
                </View>
              ) : null}
            </View>
          </Squish>
        );
      })}
    </View>
  );
}

/** 明るさ（端末に合わせる・ライト・ダーク）。ポップの昼の仲間は、夜に「夜のポップ」になる */
export function BrightnessChoice() {
  const value = usePrefs((s) => s.themeMode);
  return (
    <ChoiceRow<ThemeMode>
      label={t("明るさ")}
      hint={t("ポップ・やわらか・カラフル・ステッカー帳は、夜に「夜のポップ」になります")}
      options={THEME_MODES.map((m) => ({ id: m.id, label: t(m.label) }))}
      value={value}
      onChange={(v) => usePrefs.getState().setThemeMode(v)}
    />
  );
}

/** メインの色（ボタン・選んでいるもの・リンクの色）。はじめは着せ替えの色 */
const MAIN_COLORS: AccentPref[] = ["theme", "sakura", "sky", "mint", "lavender", "flame"];
export function MainColorChoice() {
  const value = usePrefs((s) => s.accent);
  const skinId = usePrefs((s) => s.skin);
  const theme = useTheme();
  const skinColor = (skinOf(skinId).light ?? skinOf(skinId).dark)!.accent;
  return (
    <View className="gap-[10px] px-[16px] py-[12px]">
      <Txt className="text-[15px]">{t("メインの色")}</Txt>
      <View className="flex-row flex-wrap" style={{ gap: 12 }}>
        {MAIN_COLORS.map((id) => {
          const a = ACCENTS.find((x) => x.id === id);
          const color = id === "theme" ? skinColor : theme.light ? a!.light.accent : a!.dark.accent;
          const label = id === "theme" ? t("デザインの色") : t(a!.label);
          const on = value === id || (id === "theme" && !MAIN_COLORS.includes(value));
          return (
            <Pressable
              key={id}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, checked: on }}
              aria-checked={on}
              accessibilityLabel={t("メインの色：{name}", { name: label })}
              onPress={() => {
                if (!on) feedback.tap();
                usePrefs.getState().setAccent(id);
              }}
              hitSlop={6}
              className="items-center gap-[4px]"
            >
              <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: color, borderWidth: on ? 3 : 0, borderColor: theme.colors.fg }}>
                {id === "theme" ? (
                  <View className="flex-1 items-center justify-center">
                    <Icon name="flame" size={14} color="#ffffff" weight={2.4} />
                  </View>
                ) : null}
              </View>
              <Txt tone={on ? "fg" : "sub"} className="text-[10.5px]" maxFontSizeMultiplier={1.2}>
                {label}
              </Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** 線の太さ・カードの色（ポップの仲間だけ） */
export function PopChoices() {
  const { pop } = useSkin();
  const line = usePrefs((s) => s.skinLine);
  const card = usePrefs((s) => s.skinCard);
  if (!pop) return null;
  return (
    <>
      <ChoiceRow<SkinLine>
        label={t("線の太さ")}
        options={[
          { id: "thin", label: t("細い") },
          { id: "normal", label: t("ふつう") },
          { id: "thick", label: t("太い") },
        ]}
        value={line}
        onChange={(v) => usePrefs.getState().setSkinLine(v)}
      />
      <ChoiceRow<SkinCard>
        label={t("カードの色")}
        hint={t("人ごとの色にすると、だれの投稿かが色でわかります")}
        options={[
          { id: "auto", label: t("デザインに合わせる") },
          { id: "white", label: t("白") },
          { id: "person", label: t("人ごとの色") },
        ]}
        value={card}
        onChange={(v) => usePrefs.getState().setSkinCard(v)}
      />
    </>
  );
}

/**
 * 画面ごとの見た目（theme/uiStyle.ts）：投稿の並べ方・投稿のボタン・ホームの上・下のメニュー・DM・通知を、
 * 1 つずつ「シンプル」か「デザインに合わせる」から選ぶ。上の 2 つのボタンでまとめて変えられる
 */
export function AreaStyleChoices() {
  const ui = usePrefs((s) => s.uiStyle);
  const allSimple = UI_AREAS.every((a) => ui[a.id] === "simple");
  const allDesign = UI_AREAS.every((a) => ui[a.id] === "design");
  const preset = (to: UiChoice) => {
    feedback.tap();
    usePrefs.getState().setUiStyle(to === "simple" ? DEFAULT_UI_STYLE : DESIGN_UI_STYLE);
  };
  return (
    <>
      <View className="flex-row gap-[8px] px-[16px] pb-[4px] pt-[6px]">
        {(["simple", "design"] as const).map((to) => {
          const on = to === "simple" ? allSimple : allDesign;
          return (
            <Pressable
              key={to}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={to === "simple" ? t("まとめてシンプルにする") : t("まとめてデザインに合わせる")}
              onPress={() => preset(to)}
              className={`flex-1 items-center rounded-full py-[9px] ${on ? "bg-accent" : "bg-chip"}`}
            >
              <Txt tone={on ? "panel" : "fg"} className="text-[13px] font-bold" numberOfLines={1}>
                {to === "simple" ? t("まとめてシンプル") : t("まとめてデザインどおり")}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      {UI_AREAS.map((a) => (
        <ChoiceRow<UiChoice>
          key={a.id}
          label={t(a.label)}
          options={[
            { id: "simple", label: t(a.simple) },
            { id: "design", label: t(a.design) },
          ]}
          value={ui[a.id]}
          onChange={(v) => usePrefs.getState().setUiStyle({ [a.id]: v })}
          layout="segment"
        />
      ))}
    </>
  );
}
