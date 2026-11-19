// 広場の上に重ねる小さな部品：札（Chip）・集まる人の切り替え（SourceSwitch）・丸いボタン（RoundButton）、
// だれもいないときの案内（PlazaEmpty）と、右下の「話す」のボタン（TalkButton）。見た目だけで、広場の状態は持たない
import { Pressable, View } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { withAlpha } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { isEnglish, t } from "@/i18n";
import type { PlazaSource } from "./plazaConfig";
import { STRIP_HEIGHT } from "./VoiceStrip";

export type EmptyAction = { label: string; icon: IconName; onPress: () => void };

/** 広場の上に重ねる小さな札。dot は話の輪の色 */
export function Chip({
  icon,
  label,
  onPress,
  tone = "fg",
  hint,
  dot,
  a11yLabel,
}: {
  icon: IconName;
  label: string;
  onPress?: () => void;
  tone?: "fg" | "accent" | "hot";
  hint?: string;
  dot?: string;
  /** 読み上げの名前（見える文と違うとき） */
  a11yLabel?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={a11yLabel ?? label}
      accessibilityHint={hint}
      onPress={onPress}
      disabled={!onPress}
      className="min-h-[32px] flex-row items-center gap-[6px] rounded-full px-[11px]"
      style={{ backgroundColor: withAlpha(colors.panel, 0.92), borderWidth: dot ? 2 : 1, borderColor: dot ?? colors.line }}
    >
      {dot ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} /> : null}
      <Icon name={icon} size={14} tone={tone} weight={2.3} />
      <Txt tone={tone} className="text-[12px] font-bold" numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** 広場に集まる人の切り替え（フォロー・日本語） */
export function SourceSwitch({ kind }: { kind: PlazaSource["kind"] }) {
  const { colors } = useTheme();
  const item = (k: PlazaSource["kind"], label: string) => {
    const on = kind === k;
    return (
      <Pressable
        key={k}
        accessibilityRole="button"
        accessibilityLabel={t("広場：{name}", { name: label })}
        accessibilityState={{ selected: on }}
        hitSlop={4}
        onPress={() => {
          if (on) return;
          feedback.tap();
          usePrefs.getState().setPlazaSource(k);
        }}
        className={`h-[26px] items-center justify-center rounded-full px-[10px] ${on ? "bg-accent" : ""}`}
      >
        <Txt tone={on ? undefined : "sub"} className="text-[12px] font-bold" maxFontSizeMultiplier={1.15} style={on ? { color: colors.panel } : undefined}>
          {label}
        </Txt>
      </Pressable>
    );
  };
  return (
    <View
      className="h-[32px] flex-row items-center gap-[2px] rounded-full px-[3px]"
      style={{ backgroundColor: withAlpha(colors.panel, 0.92), borderWidth: 1, borderColor: colors.line }}
    >
      {/* フォローは英語では Following。言葉の名前（日本語）はそのまま */}
      {item("follow", isEnglish() ? t("フォロー中") : t("フォロー"))}
      {item("japanese", "日本語" /* i18n-ignore */)}
    </View>
  );
}

/** 上の丸いボタン（アイコンだけ） */
export function RoundButton({
  icon,
  label,
  onPress,
  on = false,
  hot = false,
  badge,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  on?: boolean;
  /** 困っていること（つながっていない）を知らせる赤い縁 */
  hot?: boolean;
  badge?: number;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      className="h-[32px] w-[32px] items-center justify-center rounded-full"
      style={{ backgroundColor: on ? colors.accent : withAlpha(colors.panel, 0.92), borderWidth: hot ? 2 : 1, borderColor: on ? colors.accent : hot ? colors.hot : colors.line }}
    >
      <Icon name={icon} size={16} tone={on ? undefined : hot ? "hot" : "fg"} color={on ? colors.panel : undefined} weight={2.3} />
      {badge ? (
        <View
          pointerEvents="none"
          style={{ position: "absolute", right: -4, top: -4, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, alignItems: "center", justifyContent: "center", backgroundColor: on ? colors.panel : colors.accent }}
        >
          <Txt className="text-[9.5px] font-extrabold" maxFontSizeMultiplier={1} style={{ lineHeight: 12, color: on ? colors.accent : colors.panel }}>
            {badge}
          </Txt>
        </View>
      ) : null}
    </Pressable>
  );
}

/** 広場にだれもいないときの案内（読み込み中は「集まってきています」） */
export function PlazaEmpty({
  ready,
  emptyText,
  emptyAction,
  emptySecondary,
}: {
  ready: boolean;
  emptyText: string;
  emptyAction?: EmptyAction;
  emptySecondary?: EmptyAction;
}) {
  const { colors } = useTheme();
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, top: 70, alignItems: "center", zIndex: 99998 }}>
      <View className="mx-[20px] max-w-[340px] items-center gap-[10px] rounded-[20px] p-[16px]" style={{ backgroundColor: withAlpha(colors.panel, 0.95), borderWidth: 1, borderColor: colors.line }}>
        <Icon name="flame" size={26} tone="accent" />
        <Txt className="text-center text-[13.5px] leading-[20px]">
          {ready ? emptyText : t("広場に人が集まってきています…")}
        </Txt>
        {ready && emptyAction ? (
          <Pressable accessibilityRole="button" onPress={emptyAction.onPress} className="h-[36px] flex-row items-center gap-[6px] rounded-full bg-accent px-[14px]">
            <Icon name={emptyAction.icon} size={15} color={colors.panel} />
            <Txt className="text-[13px] font-bold" style={{ color: colors.panel }}>
              {emptyAction.label}
            </Txt>
          </Pressable>
        ) : null}
        {ready && emptySecondary ? (
          <Pressable accessibilityRole="button" onPress={emptySecondary.onPress} className="h-[34px] flex-row items-center gap-[6px] rounded-full bg-chip px-[14px]">
            <Icon name={emptySecondary.icon} size={15} tone="fg" />
            <Txt className="text-[13px] font-bold">{emptySecondary.label}</Txt>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** 右下の「話す」：広場で話す（自分の吹き出しになり、Nostr に投稿される） */
export function TalkButton({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("広場で話す")}
      onPress={onPress}
      className="items-center justify-center rounded-full bg-accent"
      style={{ width: 54, height: STRIP_HEIGHT - 4 }}
    >
      <Icon name="edit" size={19} color={colors.panel} weight={2.3} />
      <Txt className="text-[10.5px] font-bold" maxFontSizeMultiplier={1} style={{ color: colors.panel, lineHeight: 13 }}>
        {t("話す")}
      </Txt>
    </Pressable>
  );
}
