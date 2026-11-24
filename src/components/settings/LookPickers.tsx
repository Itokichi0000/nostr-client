// 設定 → 色と投稿の見た目（/look）の選び方：投稿の並べ方とボタン・明るさ・メインの色。
// 着せ替えは「いつもの」だけになったので、デザインを選ぶ見本の絵はやめた（2026-11-20、10-106 章）
import { Pressable, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { skinOf } from "@/theme/skins";
import { useTheme } from "@/theme/ThemeProvider";
import { ACCENTS, THEME_MODES, type AccentPref, type ThemeMode } from "@/theme/themes";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { ChoiceRow } from "./parts";
import { UI_AREAS, type UiChoice } from "@/theme/uiStyle";
import { t } from "@/i18n";

/** 設定の一覧に出す、いまの投稿の並べ方の名前 */
export function useLookName(): string {
  const post = usePrefs((s) => s.uiStyle.post);
  const area = UI_AREAS.find((a) => a.id === "post")!;
  return t(post === "simple" ? area.simple : area.design);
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

/** 明るさ（端末に合わせる・ライト・ダーク） */
export function BrightnessChoice() {
  const value = usePrefs((s) => s.themeMode);
  return (
    <ChoiceRow<ThemeMode>
      label={t("明るさ")}
      options={THEME_MODES.map((m) => ({ id: m.id, label: t(m.label) }))}
      value={value}
      onChange={(v) => usePrefs.getState().setThemeMode(v)}
    />
  );
}

/** メインの色（ボタン・選んでいるもの・リンクの色）。はじめは炎のオレンジ（着せ替えのもとの色） */
const MAIN_COLORS: AccentPref[] = ["theme", "sakura", "sky", "mint", "lavender", "misskey"];
export function MainColorChoice() {
  const value = usePrefs((s) => s.accent);
  const skinId = usePrefs((s) => s.skin);
  const theme = useTheme();
  const skin = skinOf(skinId);
  const skinColor = (theme.light ? skin.light : skin.dark).accent;
  // 前の版で選んだ色（いまの 6 つにないもの）を使っている人には、その色も並べる（実際の色と選んだ印を食い違わせない）
  const legacy = !MAIN_COLORS.includes(value) && ACCENTS.some((x) => x.id === value);
  const shownColors = legacy ? [...MAIN_COLORS, value] : MAIN_COLORS;
  return (
    <View className="gap-[10px] px-[16px] py-[12px]">
      <Txt className="text-[15.5px] leading-[21px]">{t("メインの色")}</Txt>
      <View className="flex-row flex-wrap" style={{ gap: 10 }}>
        {shownColors.map((id) => {
          const a = ACCENTS.find((x) => x.id === id);
          const color = id === "theme" ? skinColor : theme.light ? a!.light.accent : a!.dark.accent;
          const label = id === "theme" ? t("炎") : t(a!.label);
          const on = value === id || (id === "theme" && !shownColors.includes(value));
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
              {/* 選んだ印は外側の輪（色の丸の大きさは変えない）と、中のチェック */}
              <View style={{ width: 42, height: 42, borderRadius: 21, borderWidth: 2.5, borderColor: on ? theme.colors.accent : "transparent", padding: 1.5 }}>
                <View className="flex-1 items-center justify-center" style={{ borderRadius: 17, backgroundColor: color }}>
                  {/* 選んだものはどれもチェック（炎も）。選んでいない炎だけ、炎の印で「もとの色」とわかるように */}
                  {on ? <Icon name="check" size={15} color="#ffffff" weight={2.6} /> : id === "theme" ? <Icon name="flame" size={14} color="#ffffff" weight={2.4} /> : null}
                </View>
              </View>
              <Txt tone={on ? "accent" : "sub"} className={`text-[12px] ${on ? "font-bold" : ""}`} maxFontSizeMultiplier={1.2}>
                {label}
              </Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** 投稿の並べ方（区切り線のリスト・カード）と、投稿のボタン（アイコンと数・枠つき）（theme/uiStyle.ts） */
export function AreaStyleChoices() {
  const ui = usePrefs((s) => s.uiStyle);
  return (
    <>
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
