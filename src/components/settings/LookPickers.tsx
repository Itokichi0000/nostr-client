// 投稿の見た目（デザイン・色・並べ方・枠・ボタン・スタンプ・リポスト）と、けむりの輪を選ぶ部品。
// 選ぶものが多いので、まず「デザイン」（組み合わせ）を絵で選び、色を選び、気になるところだけ「細かく選ぶ」で 1 つずつ変える形にする。
// 1 つの選び方には名前の札だけを並べ、説明は選んでいるものの 1 行だけを出す（全部の説明を並べると長すぎて選べなかった）
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, useWindowDimensions, View, type DimensionValue } from "react-native";

import { Ringed, type RingKind } from "@/components/home/StoriesBar";
import { Icon } from "@/components/icons/Icon";
import { MOTION, SquishView, useSquish } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import {
  ACTION_STYLES,
  isDesignId,
  LOOK_PRESETS,
  POST_FRAMES,
  POST_LAYOUTS,
  REACTION_STYLES,
  REPOST_STYLES,
  STORY_CLOSE_STYLES,
  STORY_RING_COLORS,
  STORY_RING_WIDTHS,
  STORY_SEEN_STYLES,
  type PostLook,
  type StoryRingLook,
} from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { ACCENTS, PALETTES, paletteModes, THEME_MODES, type AccentPref } from "@/theme/themes";
import { LookThumb, PaletteThumb } from "./LookThumbs";

/** 見本に使う人（色が分かれるように、決まった公開鍵を使う） */
const SAMPLE_PEOPLE = ["0a".repeat(32), "13".repeat(32), "26".repeat(32)];

/** いまの投稿の見た目 */
function useCurrentLook(): PostLook {
  const layout = usePrefs((p) => p.postLayout);
  const frame = usePrefs((p) => p.postFrame);
  const action = usePrefs((p) => p.actionStyle);
  const reaction = usePrefs((p) => p.reactionStyle);
  const repost = usePrefs((p) => p.repostStyle);
  return { layout, frame, action, reaction, repost };
}

const sameLook = (a: PostLook, b: PostLook) =>
  a.layout === b.layout && a.frame === b.frame && a.action === b.action && a.reaction === b.reaction && a.repost === b.repost;

/** いまの見た目の短い名前（組み合わせのどれかなら、その名前） */
export function useLookName(): string {
  const look = useCurrentLook();
  const preset = LOOK_PRESETS.find((p) => sameLook(p.look, look));
  if (preset) return t(preset.label);
  return t("{a}・{b} など", { a: t(POST_LAYOUTS.find((l) => l.id === look.layout)?.label ?? ""), b: t(REACTION_STYLES.find((r) => r.id === look.reaction)?.label ?? "") });
}

/** 名前の札（選ぶもの 1 つ）。押すと沈み、離すとばねで戻る */
function Chip({ on, label, a11y, onPress }: { on: boolean; label: string; a11y: string; onPress: () => void }) {
  const squish = useSquish(MOTION.press);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={a11y}
      onPress={() => {
        if (!on) feedback.tap();
        onPress();
      }}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      hitSlop={3}
    >
      {/* 地は沈む中身に（押せる範囲は沈まない） */}
      <SquishView style={squish.style}>
        <View className={`h-[34px] flex-row items-center gap-[4px] rounded-full px-[13px] ${on ? "bg-accent" : "bg-chip"}`}>
          {on ? <Icon name="check" size={13} tone="panel" weight={3} /> : null}
          <Txt tone={on ? "panel" : "fg"} className="text-[13px] font-bold" numberOfLines={1}>
            {label}
          </Txt>
        </View>
      </SquishView>
    </Pressable>
  );
}

/** 1 つの選び方：見出し・札を横に並べる・選んでいるものの説明 1 行 */
function Choice<T extends string>({
  title,
  list,
  value,
  onPick,
}: {
  title: string;
  list: { id: T; label: string; hint?: string }[];
  value: T;
  onPick: (id: T) => void;
}) {
  const found = list.find((c) => c.id === value)?.hint;
  const hint = found ? t(found) : undefined;
  return (
    <View className="gap-[7px] py-[8px]">
      <View className="flex-row items-baseline gap-[8px] px-[16px]">
        <Txt className="text-[14px] font-bold">{title}</Txt>
        {hint ? (
          <Txt tone="sub" className="flex-1 text-[11.5px]" numberOfLines={1}>
            {hint}
          </Txt>
        ) : null}
      </View>
      <ScrollView
        scrollsToTop={false}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, flexShrink: 0 }}
        contentContainerStyle={{ gap: 6, paddingHorizontal: 16 }}
        accessibilityRole="radiogroup"
        accessibilityLabel={title}
      >
        {list.map((c) => (
          <Chip key={c.id} on={value === c.id} label={t(c.label)} a11y={t("{name}：{label}", { name: title, label: t(c.label) })} onPress={() => onPick(c.id)} />
        ))}
      </ScrollView>
    </View>
  );
}

/** 画面の幅から、札を何列に並べるか（スマホは 2 列、広い画面は 3・4 列） */
function useColumns(narrow: number, wide: number): DimensionValue {
  const { width } = useWindowDimensions();
  const n = width >= 900 ? wide : width >= 600 ? Math.max(narrow, wide - 1) : narrow;
  return `${Math.floor(1000 / n - 15) / 10}%` as DimensionValue;
}

/** まとまりの見出し（デザイン・色・細かく選ぶ） */
export function SectionHead({ title, hint, icon }: { title: string; hint?: string; icon?: "smile" | "sliders" | "eye" | "layers" | "flame" | "user" }) {
  return (
    <View className="gap-[2px] px-[16px] pb-[8px] pt-[14px]">
      <View className="flex-row items-center gap-[7px]">
        {icon ? <Icon name={icon} size={17} tone="accent" weight={2.2} /> : null}
        <Txt round accessibilityRole="header" className="text-[16px]">
          {title}
        </Txt>
      </View>
      {hint ? (
        <Txt tone="sub" className="text-[12px] leading-[17px]">
          {hint}
        </Txt>
      ) : null}
    </View>
  );
}

/** 絵の札（デザイン・色のテーマ）。選んでいるものはアクセントの色の枠と ✓ */
function PictureCard({
  on,
  a11y,
  width,
  picture,
  label,
  hint,
  badge,
  onPress,
}: {
  on: boolean;
  a11y: string;
  width: DimensionValue;
  picture: ReactNode;
  label: string;
  hint?: string;
  badge?: string;
  onPress: () => void;
}) {
  const squish = useSquish(MOTION.press);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={a11y}
      onPress={() => {
        if (!on) feedback.tap();
        onPress();
      }}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      // 横にすべらせる列の中なので、すべらせはじめた指では沈ませない
      unstable_pressDelay={60}
      style={{ width }}
    >
      <SquishView style={squish.style}>
        <View className={`gap-[6px] rounded-[16px] border-2 p-[5px] ${on ? "border-accent bg-soft" : "border-line bg-panel"}`}>
          {picture}
          <View className="gap-[1px] px-[4px] pb-[3px]">
            <View className="flex-row items-center gap-[4px]">
              <Txt tone={on ? "accent" : "fg"} className="shrink text-[13.5px] font-bold" numberOfLines={1}>
                {label}
              </Txt>
              {on ? <Icon name="check" size={13} tone="accent" weight={3} /> : null}
              {badge ? (
                <View className="ml-auto rounded-full bg-chip px-[6px]">
                  <Txt tone="sub" className="text-[10px] font-bold" maxFontSizeMultiplier={1.2}>
                    {badge}
                  </Txt>
                </View>
              ) : null}
            </View>
            {hint ? (
              <Txt tone="sub" className="text-[11px] leading-[15px]" numberOfLines={2}>
                {hint}
              </Txt>
            ) : null}
          </View>
        </View>
      </SquishView>
    </Pressable>
  );
}

/** デザイン（組み合わせ）を絵で選ぶ。選ぶとそのデザインに合う色のテーマを、押せば合わせられる形で出す */
export function LookGallery() {
  const look = useCurrentLook();
  const setLook = usePrefs((p) => p.setPostLook);
  const palette = usePrefs((p) => p.palette);
  const setPalette = usePrefs((p) => p.setPalette);
  const width = useColumns(2, 4);
  const current = LOOK_PRESETS.find((p) => sameLook(p.look, look));
  const custom = !current;
  const suggest = current?.palette && current.palette !== palette ? PALETTES.find((p) => p.id === current.palette) : undefined;
  return (
    <View>
      <SectionHead
        title={t("デザイン")}
        icon="smile"
        hint={custom ? t("いまは自分で組み合わせた形です") : t("まずここから選び、気になるところだけ下で変えられます")}
      />
      <View className="flex-row flex-wrap justify-between gap-y-[10px] px-[16px]" accessibilityRole="radiogroup" accessibilityLabel={t("組み合わせ")}>
        {LOOK_PRESETS.map((p) => (
          <PictureCard
            key={p.id}
            on={sameLook(p.look, look)}
            a11y={t("組み合わせ：{label}", { label: t(p.label) })}
            width={width}
            picture={<LookThumb look={p.look} />}
            label={t(p.label)}
            hint={p.hint ? t(p.hint) : undefined}
            badge={isDesignId(p.look.frame) ? t("新") : undefined}
            onPress={() => setLook(p.look)}
          />
        ))}
      </View>
      {suggest ? (
        <View className="mx-[16px] mt-[10px] flex-row items-center gap-[10px] rounded-[14px] bg-chip px-[12px] py-[9px]">
          <Icon name="sliders" size={16} tone="accent" weight={2.2} />
          <Txt className="flex-1 text-[12.5px] leading-[17px]">
            {t("このデザインには、色のテーマ「{label}」もよく合います", { label: t(suggest.label) })}
          </Txt>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("色のテーマを「{label}」にする", { label: t(suggest.label) })}
            onPress={() => {
              feedback.tap();
              setPalette(suggest.id);
            }}
            hitSlop={6}
            className="rounded-full bg-accent px-[12px] py-[6px]"
          >
            <Txt tone="panel" className="text-[12.5px] font-bold">
              {t("合わせる")}
            </Txt>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** 色：色のテーマ・明るさ・アクセントの色 */
export function ColorChoices() {
  const theme = useTheme();
  const palette = usePrefs((p) => p.palette);
  const mode = usePrefs((p) => p.themeMode);
  const accent = usePrefs((p) => p.accent);
  const setPalette = usePrefs((p) => p.setPalette);
  const setMode = usePrefs((p) => p.setThemeMode);
  const setAccent = usePrefs((p) => p.setAccent);
  const width = useColumns(2, 4);
  const current = PALETTES.find((p) => p.id === palette) ?? PALETTES[0];
  const fixed = paletteModes(current);
  const themeAccent = (theme.light ? current.light : current.dark)?.accent ?? theme.colors.accent;
  const swatches: { id: AccentPref; label: string; color: string }[] = [
    { id: "theme", label: t("テーマの色"), color: themeAccent },
    ...ACCENTS.map((a) => ({ id: a.id as AccentPref, label: t(a.label), color: theme.light ? a.light.accent : a.dark.accent })),
  ];
  return (
    <View>
      <SectionHead title={t("色")} icon="eye" hint={t("アプリ全体の色です。投稿の枠の中だけ決まった色のデザイン（ターミナルなど）もあります")} />
      <Txt className="px-[16px] pb-[7px] text-[14px] font-bold">{t("色のテーマ")}</Txt>
      <View className="flex-row flex-wrap justify-between gap-y-[10px] px-[16px]" accessibilityRole="radiogroup" accessibilityLabel={t("色のテーマ")}>
        {PALETTES.map((p) => {
          const modes = paletteModes(p);
          return (
            <PictureCard
              key={p.id}
              on={p.id === palette}
              a11y={t("テーマ：{label}", { label: t(p.label) })}
              width={width}
              picture={<PaletteThumb palette={p} dark={!theme.light} />}
              label={t(p.label)}
              hint={p.hint ? t(p.hint) : undefined}
              badge={modes === "both" ? t("昼と夜") : modes === "dark" ? t("夜だけ") : t("昼だけ")}
              onPress={() => setPalette(p.id)}
            />
          );
        })}
      </View>

      <View className="gap-[7px] pt-[14px]">
        <Txt className="px-[16px] text-[14px] font-bold">{t("明るさ")}</Txt>
        <View className="flex-row flex-wrap gap-[6px] px-[16px]" accessibilityRole="radiogroup" accessibilityLabel={t("明るさ")}>
          {THEME_MODES.map((m) => (
            <Chip key={m.id} on={mode === m.id} label={t(m.label)} a11y={t("明るさ：{label}", { label: t(m.label) })} onPress={() => setMode(m.id)} />
          ))}
        </View>
        <Txt tone="sub" className="px-[16px] text-[11.5px] leading-[16px]">
          {fixed === "both"
            ? t("昼と夜があるテーマは、ここで明るさを選べます")
            : fixed === "dark"
              ? t("「{label}」はいつも暗い色です（明るさは、昼と夜があるテーマで使います）", { label: t(current.label) })
              : t("「{label}」はいつも明るい色です（明るさは、昼と夜があるテーマで使います）", { label: t(current.label) })}
        </Txt>
      </View>

      <View className="gap-[8px] pt-[14px]">
        <Txt className="px-[16px] text-[14px] font-bold">{t("アクセントの色")}</Txt>
        <View className="flex-row flex-wrap gap-x-[6px] gap-y-[10px] px-[12px]" accessibilityRole="radiogroup" accessibilityLabel={t("アクセントの色")}>
          {swatches.map((a) => {
            const on = accent === a.id;
            return (
              <Pressable
                key={a.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                aria-checked={on}
                accessibilityLabel={t("アクセントの色：{label}", { label: a.label })}
                onPress={() => {
                  if (!on) feedback.tap();
                  setAccent(a.id);
                }}
                hitSlop={2}
                className="w-[58px] items-center gap-[4px]"
              >
                <View
                  className="h-[40px] w-[40px] items-center justify-center rounded-full"
                  style={{ borderWidth: 3, borderColor: on ? theme.colors.fg : a.id === "theme" ? theme.colors.line : "transparent", borderStyle: a.id === "theme" && !on ? "dashed" : "solid" }}
                >
                  <View className="h-[30px] w-[30px] items-center justify-center rounded-full" style={{ backgroundColor: a.color }}>
                    {on ? <Icon name="check" size={15} tone="panel" weight={3} /> : null}
                  </View>
                </View>
                <Txt tone={on ? "fg" : "sub"} className="text-[11px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.2}>
                  {a.label}
                </Txt>
              </Pressable>
            );
          })}
        </View>
        <Txt tone="sub" className="px-[16px] text-[11.5px] leading-[16px]">
          {t("ボタン・選んでいるもの・自分のリアクションの色。「テーマの色」は、色のテーマにもとからある色です")}
        </Txt>
      </View>
    </View>
  );
}

/** 細かく選ぶ：並べ方・枠・ボタン・スタンプ・リポストを 1 つずつ。初めはたたむ（自分で組み合わせているときは開く） */
export function FineChoices() {
  const p = usePrefs();
  const look = useCurrentLook();
  const custom = !LOOK_PRESETS.some((x) => sameLook(x.look, look));
  const [open, setOpen] = useState(custom);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        accessibilityLabel={t("細かく選ぶ（並べ方・枠・ボタン・スタンプ・リポスト）")}
        onPress={() => {
          feedback.tap();
          setOpen((o) => !o);
        }}
        className="mx-[16px] mt-[14px] flex-row items-center gap-[10px] rounded-[14px] bg-chip px-[12px] py-[11px]"
        style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
      >
        <Icon name="sliders" size={17} tone="accent" weight={2.2} />
        <View className="flex-1 gap-[1px]">
          <Txt className="text-[14px] font-bold">{t("細かく選ぶ")}</Txt>
          <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
            {t("並べ方・枠・ボタン・スタンプ・リポストを 1 つずつ")}
          </Txt>
        </View>
        <Icon name={open ? "chevron-down" : "chevron-right"} size={18} tone="sub" />
      </Pressable>
      {open ? (
        <View className="pt-[4px]">
          <Choice title={t("並べ方")} list={POST_LAYOUTS} value={p.postLayout} onPick={p.setPostLayout} />
          <Choice title={t("枠")} list={POST_FRAMES} value={p.postFrame} onPick={p.setPostFrame} />
          <Choice title={t("ボタン")} list={ACTION_STYLES} value={p.actionStyle} onPick={p.setActionStyle} />
          <Choice title={t("スタンプ")} list={REACTION_STYLES} value={p.reactionStyle} onPick={p.setReactionStyle} />
          <Choice title={t("リポスト")} list={REPOST_STYLES} value={p.repostStyle} onPick={p.setRepostStyle} />
        </View>
      ) : null}
    </View>
  );
}

/** 投稿の見た目の選び方（デザイン・色・細かく選ぶ） */
export function PostLookChoices() {
  return (
    <View>
      <LookGallery />
      <ColorChoices />
      <FineChoices />
    </View>
  );
}

/** けむり（ストーリー）の輪：色・太さ・見た人の輪・親しい友達の輪 */
export function StoryRingPicker() {
  const look = usePrefs((p) => p.storyRing);
  const set = usePrefs((p) => p.setStoryRing);
  const me = useAccount((s) => s.pubkey);
  const samples: { kind: RingKind; label: string; pubkey: string }[] = [
    { kind: "unseen", label: t("まだ見ていない"), pubkey: me ?? SAMPLE_PEOPLE[0] },
    { kind: "close", label: t("親しい友達"), pubkey: SAMPLE_PEOPLE[1] },
    { kind: "seen", label: t("見た"), pubkey: SAMPLE_PEOPLE[2] },
  ];
  return (
    <View>
      <View className="mx-[16px] flex-row justify-around rounded-[16px] bg-panel py-[10px]" accessibilityLabel={t("Kemuri の輪の見本")}>
        {samples.map((s) => (
          <View key={s.kind} className="items-center gap-[4px]">
            <Ringed pubkey={s.pubkey} kind={s.kind} avatar={50} ring={58} look={look} />
            <Txt tone="sub" className="text-[11px]">
              {s.label}
            </Txt>
          </View>
        ))}
      </View>
      <Choice title={t("輪の色")} list={STORY_RING_COLORS} value={look.color} onPick={(color) => set({ color })} />
      <Choice title={t("太さ")} list={STORY_RING_WIDTHS} value={look.width} onPick={(width) => set({ width })} />
      <Choice title={t("見た人の輪")} list={STORY_SEEN_STYLES} value={look.seen} onPick={(seen) => set({ seen })} />
      <Choice title={t("親しい友達だけの Kemuri")} list={STORY_CLOSE_STYLES} value={look.close} onPick={(close) => set({ close })} />
    </View>
  );
}

export type { StoryRingLook };
