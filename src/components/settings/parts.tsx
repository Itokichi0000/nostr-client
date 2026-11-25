// 設定の画面の部品。iOS の「設定」と同じ形：角の丸いカードの中に 1 行ずつ並べ、行のあいだに細い線を引く。
// 2026-11-02 本人の依頼「設定の項目も多いのはいいけど非常にみにくい、わかりにくい。とにかく見やすい UI に」：
//  - 1 つの設定は 1 行（左に名前、右にスイッチ・いまの値・＞）。説明は 1 行まで
//  - 長い説明はカードの下の小さな注（footer）か、「くわしく」を押すと開く中（more）へ
//  - まとまりはカードに分け、カードの上に小さな見出し（title）
// 新しい設定を足すときも、ここの部品（Card・Row・SwitchRow・ChoiceRow・RadioRow・Block）で組む（画面ごとに自前の形を作らない）
import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { router } from "expo-router";
import { Animated as RNAnimated, Easing as RNEasing, Platform, Pressable, StyleSheet, View, type LayoutChangeEvent, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from "react-native-reanimated";

import { useConnectedRelays } from "@/hooks/useRelayCount";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { countRender } from "@/nostr/diagnostics";
import { useTheme } from "@/theme/ThemeProvider";
import { Icon, type IconName } from "../icons/Icon";
import { CURVE, DURATION, Enter, MOTION, RowPress, SPRING, Squish, SwitchFace, Vanish, cssCurve } from "../motion";
import { Txt, type Tone } from "../Txt";

/** 行の左右の余白 */
export const ROW_PAD = 16;
/** 行の頭の色の四角の大きさ */
const TILE = 30;
/** 区切り線の太さ（iPhone・Android の hairline は細すぎて、淡い線の色では見えなかった） */
const HAIR = Platform.OS === "web" ? 1 : StyleSheet.hairlineWidth * 2;

/**
 * 行の上の細い区切り線。カードのいちばん上の行の線は、カードの縁に隠れる（Card が中身を線 1 本分だけ上へずらす）。
 * 行が条件で出たり消えたりしても、線が二重・余分にならない
 */
export function RowLine({ inset = ROW_PAD }: { inset?: number }) {
  return <View pointerEvents="none" className="bg-line" style={{ position: "absolute", top: 0, left: inset, right: 0, height: HAIR }} />;
}

/** カードの上の小さな見出し */
export function CardTitle({ children }: { children: string }) {
  return (
    <Txt tone="sub" accessibilityRole="header" className="px-[32px] pb-[7px] text-[13px] font-bold" maxFontSizeMultiplier={1.4}>
      {children}
    </Txt>
  );
}

/** カードの下の小さな注 */
export function Footnote({ children, tone = "sub" }: { children: ReactNode; tone?: Tone }) {
  return (
    <Txt tone={tone} className="text-[12px] leading-[18px]">
      {children}
    </Txt>
  );
}

/** 開いているかで 90 度まわる ＞（ぱっと向きを替えない）。iPhone・Android は Animated（画面の側で動く）、Web は CSS の transition */
export function TurnChevron({ open, tone = "accent", size = 13 }: { open: boolean; tone?: "accent" | "sub"; size?: number }) {
  const reduced = useReducedMotion();
  const [v] = useState(() => new RNAnimated.Value(open ? 1 : 0));
  const [rotate] = useState(() => v.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "90deg"] }));
  useEffect(() => {
    if (Platform.OS === "web") return;
    v.stopAnimation();
    if (reduced) v.setValue(open ? 1 : 0);
    else RNAnimated.timing(v, { toValue: open ? 1 : 0, duration: DURATION.crossfade, easing: RNEasing.bezier(CURVE.out[0], CURVE.out[1], CURVE.out[2], CURVE.out[3]), useNativeDriver: true }).start();
  }, [open, reduced, v]);
  const icon = <Icon name="chevron-right" size={size} tone={tone} weight={tone === "accent" ? 2.4 : undefined} />;
  if (Platform.OS === "web")
    return (
      <View
        style={
          {
            transform: [{ rotate: open ? "90deg" : "0deg" }],
            transitionProperty: reduced ? undefined : "transform",
            transitionDuration: `${DURATION.crossfade}ms`,
            transitionTimingFunction: cssCurve(CURVE.out),
          } as unknown as ViewStyle
        }
      >
        {icon}
      </View>
    );
  return <RNAnimated.View style={{ transform: [{ rotate }] }}>{icon}</RNAnimated.View>;
}

/**
 * 「くわしく」を押すと開く長い説明（はじめは閉じておく。読みたい人だけが開く）。
 * 開くと下からふわっと浮かび、閉じると少し縮みながら薄くなってから消える（ぱっと出し入れしない）
 */
export function More({ children, label: given }: { children: ReactNode; label?: string }) {
  const label = given ?? t("くわしく");
  const [open, setOpen] = useState(false);
  // 閉じたあとも、消えきるまでは描く
  const [shown, setShown] = useState(false);
  if (open && !shown) setShown(true);
  return (
    <View className="gap-[2px]">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={open ? t("{label}を閉じる", { label }) : label}
        accessibilityState={{ expanded: open }}
        hitSlop={8}
        onPress={() => {
          feedback.tap();
          setOpen((v) => !v);
        }}
        className="flex-row items-center gap-[3px] self-start py-[2px]"
      >
        <Txt tone="accent" className="text-[12px] font-bold">
          {open ? t("閉じる") : label}
        </Txt>
        <TurnChevron open={open} />
      </Pressable>
      {shown ? (
        <Vanish gone={!open} onGone={() => setShown(false)}>
          <Enter playKey="more">
            <Footnote>{children}</Footnote>
          </Enter>
        </Vanish>
      ) : null}
    </View>
  );
}

/**
 * 設定のカード。title：カードの上の小さな見出し、footer：カードの下の注（大事な注意はここ）、more：「くわしく」の中に入れる長い説明。
 * 中身は Row・SwitchRow・ChoiceRow・RadioRow・Block（どれも上に区切り線を引く）
 */
export function Card({ title, footer, more, children, testID }: { title?: string; footer?: ReactNode; more?: ReactNode; children: ReactNode; testID?: string }) {
  return (
    <View className="mb-[22px]" testID={testID}>
      {title ? <CardTitle>{title}</CardTitle> : null}
      <View
className="mx-[16px] overflow-hidden rounded-[16px] border border-line bg-panel">
        <View style={{ marginTop: -HAIR }}>{children}</View>
      </View>
      {footer || more ? (
        <View className="gap-[4px] px-[32px] pt-[7px]">
          {typeof footer === "string" ? <Footnote>{footer}</Footnote> : footer}
          {more ? <More>{more}</More> : null}
        </View>
      ) : null}
    </View>
  );
}

/** 角の丸い色の四角に白いアイコン（設定の一覧の行の頭）。地の色はまとまりごとに変えて、見分けやすくする */
export function IconTile({ icon, color, size = TILE }: { icon: IconName; color: string; size?: number }) {
  return (
    <View className="items-center justify-center" style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: color }}>
      <Icon name={icon} size={Math.round(size * 0.58)} color="#ffffff" weight={2.2} />
    </View>
  );
}

/** 行の頭（色の四角か、ふつうのアイコンか、渡された部品）。区切り線をどこから引くかも返す */
function useLead(icon?: IconName, iconColor?: string, tone: Tone = "sub", custom?: { node: ReactNode; size: number }) {
  if (custom) return { lead: custom.node, inset: ROW_PAD + custom.size + 12 };
  if (!icon) return { lead: null, inset: ROW_PAD };
  const lead = iconColor ? (
    <IconTile icon={icon} color={iconColor} />
  ) : (
    <View className="w-[30px] items-center">
      <Icon name={icon} size={21} tone={tone === "hot" ? "hot" : tone === "accent" ? "accent" : "sub"} />
    </View>
  );
  return { lead, inset: ROW_PAD + TILE + 12 };
}

/** 名前（と 1 行の説明） */
function LabelBlock({ label, hint, tone = "fg", bold }: { label: string; hint?: ReactNode; tone?: Tone; bold?: boolean }) {
  return (
    <View className="min-w-0 flex-1 gap-[2px]">
      <Txt tone={tone} className={`text-[15.5px] leading-[21px] ${bold ? "font-bold" : ""}`}>
        {label}
      </Txt>
      {hint ? (
        typeof hint === "string" ? (
          <Txt tone="sub" className="text-[12.5px] leading-[17px]">
            {hint}
          </Txt>
        ) : (
          hint
        )
      ) : null}
    </View>
  );
}

type RowProps = {
  label: string;
  /** 名前の下の 1 行の説明（短く） */
  hint?: ReactNode;
  icon?: IconName;
  /** 渡すと、アイコンを色の四角に入れる */
  iconColor?: string;
  /** アイコンの代わりに頭に置く部品（アイコンの写真など）と、その幅 */
  lead?: ReactNode;
  leadSize?: number;
  /** 右に出すいまの値（灰色の文字） */
  value?: string;
  /** 右に置く部品（ボタン・札など） */
  right?: ReactNode;
  /** 押すと動く行（右に ＞ を出す） */
  onPress?: () => void;
  /** ＞ を出すか（既定は onPress があれば出す。押すと何かをする行は false に） */
  chevron?: boolean;
  /** 名前の色（hot：ログアウトなど取り返しのつかないもの） */
  tone?: Tone;
  bold?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** 読み上げで名前のあとに読む、いまの値（名前は変えない） */
  accessibilityValue?: { text: string };
  accessibilityRole?: "button" | "link";
  disabled?: boolean;
  /** 押すとその場で開く行の、開いているか（読み上げに伝える） */
  expanded?: boolean;
  testID?: string;
};

/** 設定の 1 行。左に名前、右にいまの値・部品・＞ */
export function Row({ label, hint, icon, iconColor, lead: custom, leadSize = TILE, value, right, onPress, chevron, tone = "fg", bold, accessibilityLabel, accessibilityHint, accessibilityValue, accessibilityRole = "button", disabled, expanded, testID }: RowProps) {
  countRender("SettingsRow");
  const { lead, inset } = useLead(icon, iconColor, tone, custom ? { node: custom, size: leadSize } : undefined);
  const body = (
    <>
      <RowLine inset={inset} />
      {lead}
      <LabelBlock label={label} hint={hint} tone={tone} bold={bold} />
      {value ? (
        <Txt tone="sub" className="shrink text-[14.5px]" numberOfLines={1} style={{ maxWidth: "48%" }}>
          {value}
        </Txt>
      ) : null}
      {right}
      {onPress && (chevron ?? true) ? <Icon name="chevron-right" size={18} tone="sub" /> : null}
    </>
  );
  const className = "min-h-[52px] flex-row items-center gap-[12px] px-[16px] py-[11px]";
  if (!onPress)
    return (
      // 押せない行でも、名前を決めてあれば読み上げはその名前で 1 つにまとめる
      <View className={className} testID={testID} accessible={!!accessibilityLabel} accessibilityLabel={accessibilityLabel}>
        {body}
      </View>
    );
  return (
    <RowPress
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityValue={accessibilityValue}
      accessibilityState={expanded === undefined ? { disabled: !!disabled } : { disabled: !!disabled, expanded }}
      disabled={disabled}
      onPress={onPress}
      className={className}
      style={disabled ? { opacity: 0.45 } : undefined}
      testID={testID}
    >
      {body}
    </RowPress>
  );
}

/** オン・オフの行。行のどこを押しても切り替わる（スイッチの見た目は行のいちばん最後に置く。自動の確認がつまみを見る） */
export function SwitchRow({
  label,
  hint,
  value,
  onChange,
  icon,
  iconColor,
  disabled,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  icon?: IconName;
  iconColor?: string;
  disabled?: boolean;
}) {
  countRender("SettingsRow");
  const { lead, inset } = useLead(icon, iconColor);
  return (
    <RowPress
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      aria-checked={value}
      disabled={disabled}
      onPress={() => {
        feedback.tap();
        onChange(!value);
      }}
      className="min-h-[52px] flex-row items-center gap-[12px] px-[16px] py-[11px]"
      style={disabled ? { opacity: 0.45 } : undefined}
    >
      <RowLine inset={inset} />
      {lead}
      <LabelBlock label={label} hint={hint} />
      <SwitchFace on={value} />
    </RowPress>
  );
}

export type ChoiceOption<T> = { id: T; label: string; desc?: string };

/** 札が横に並びきるか（4 つまで・どれも 7 文字まで）。並びきらないものは折り返す札にする */
const fitsSegment = (options: ChoiceOption<unknown>[]) => options.length <= 4 && options.every((o) => o.label.length <= 7);

/**
 * 選ぶ行：上に名前、下に選ぶもの。少ないもの（4 つまで）は横いっぱいの切り替え（セグメント）、多いものは折り返す札。
 * 選んでいるものの説明（desc）だけを 1 行出す（全部の説明を並べない）。
 * 読み上げ・自動の確認の名前は「<title>：<名前>」（title を渡さなければ label）
 */
export function ChoiceRow<T extends string | number>({
  label,
  title,
  hint,
  options,
  value,
  onChange,
  layout = "auto",
  disabled,
}: {
  label: string;
  /** 読み上げの名前の頭（既定は label） */
  title?: string;
  hint?: string;
  options: ChoiceOption<T>[];
  value: T;
  onChange: (v: T) => void;
  layout?: "auto" | "segment" | "chips";
  disabled?: boolean;
}) {
  const current = options.find((o) => o.id === value);
  const segment = layout === "segment" || (layout === "auto" && fitsSegment(options));
  const name = title ?? label;
  // 選び直したときだけ、下の説明がふわっと入れ替わる（開いたときは動かさない）
  const [changes, setChanges] = useState({ value, n: 0 });
  if (changes.value !== value) setChanges({ value, n: changes.n + 1 });
  return (
    <View className="gap-[10px] px-[16px] py-[12px]">
      <RowLine />
      <LabelBlock label={label} hint={hint} />
      {segment ? (
        <Segmented name={name} options={options} value={value} onChange={onChange} disabled={disabled} />
      ) : (
        <View className="flex-row flex-wrap gap-[6px]">
          {options.map((o) => (
            <Chip key={String(o.id)} on={o.id === value} label={o.label} a11y={t("{name}：{label}", { name, label: o.label })} disabled={disabled} onPress={() => onChange(o.id)} />
          ))}
        </View>
      )}
      {current?.desc ? (
        <Enter playKey={changes.n > 0 ? String(changes.n) : null} kind="fade">
          <Txt tone="sub" className="text-[12.5px] leading-[17px]">
            {current.desc}
          </Txt>
        </Enter>
      ) : null}
    </View>
  );
}

/**
 * セグメントの選んでいるところの地。選び直すと、ばねで横にすべって移る（ぱっと塗り替えない）。
 * 札の位置を測るまでは返す placed が false（そのあいだは選んだ札そのものを塗る）
 */
function useSegmentPill(value: string) {
  const reduced = useReducedMotion();
  // 札ごとの位置（onLayout）。描くときには読まない
  const layouts = useRef(new Map<string, { x: number; width: number }>());
  const [measured, setMeasured] = useState(0);
  const [placed, setPlaced] = useState(false);
  const left = useSharedValue(0);
  const width = useSharedValue(0);
  // 選び直した・札の幅が変わった：ばねですべって移る
  useEffect(() => {
    const at = layouts.current.get(value);
    if (!at || !placed) return;
    left.set(reduced ? at.x : withSpring(at.x, SPRING.slide));
    width.set(reduced ? at.width : withSpring(at.width, SPRING.slide));
  }, [value, measured, placed, reduced, left, width]);
  const style = useAnimatedStyle(() => ({ left: left.get(), width: width.get() }));
  const measure = (id: string) => (e: LayoutChangeEvent) => {
    const at = { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width };
    layouts.current.set(id, at);
    if (id === value && !placed) {
      // はじめて置くときは動かさない（開いたときにすべってこない）。置いてから、札の塗りを地に任せる
      left.set(at.x);
      width.set(at.width);
      setPlaced(true);
    } else setMeasured((n) => n + 1);
  };
  return { style, placed, measure };
}

/** 横いっぱいの切り替え（iOS のセグメント）。押すと沈み、選んだものは炎の色で塗る（塗りは、選び直すとすべって移る） */
export function Segmented<T extends string | number>({
  name,
  options,
  value,
  onChange,
  disabled,
}: {
  name: string;
  options: ChoiceOption<T>[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const pill = useSegmentPill(String(value));
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={name} className="flex-row rounded-[13px] bg-chip p-[3px]" style={{ gap: 3, opacity: disabled ? 0.45 : 1 }}>
      <Animated.View pointerEvents="none" style={[{ position: "absolute", top: 3, bottom: 3, borderRadius: 10, backgroundColor: colors.accent, opacity: pill.placed ? 1 : 0 }, pill.style]} />
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Squish
            key={String(o.id)}
            onLayout={pill.measure(String(o.id))}
            accessibilityRole="radio"
            accessibilityLabel={t("{name}：{label}", { name, label: o.label })}
            accessibilityState={{ checked: on, disabled: !!disabled }}
            aria-checked={on}
            disabled={disabled}
            to={MOTION.press}
            onPress={() => {
              if (!on) feedback.tap();
              onChange(o.id);
            }}
            style={SEGMENT}
            faceStyle={{
              minHeight: 36,
              paddingHorizontal: 6,
              paddingVertical: 6,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 10,
              // 塗りは、すべる地（pill）に任せる。位置を測るまでは、選んだ札そのものを塗る
              backgroundColor: on && !pill.placed ? colors.accent : "transparent",
            }}
          >
            <Txt tone={on ? "panel" : "fg"} className="text-center text-[13.5px] font-bold" numberOfLines={2} maxFontSizeMultiplier={1.4}>
              {o.label}
            </Txt>
          </Squish>
        );
      })}
    </View>
  );
}

/** 名前の長さに合わせて幅を分ける（「端末に合わせる」が 2 行に折れないように）。残りは等しく広げる */
const SEGMENT = { flexGrow: 1, flexShrink: 1, flexBasis: "auto", minWidth: 0 } as const;

/** 折り返して並べる札（1 つを選ぶ） */
function Chip({ on, label, a11y, onPress, disabled }: { on: boolean; label: string; a11y: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <Squish
      accessibilityRole="radio"
      accessibilityLabel={a11y}
      accessibilityState={{ checked: on, disabled: !!disabled }}
      aria-checked={on}
      disabled={disabled}
      to={MOTION.press}
      onPress={() => {
        if (!on) feedback.tap();
        onPress();
      }}
      faceStyle={{ minHeight: 34, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 13, borderRadius: 17, backgroundColor: on ? colors.accent : colors.chip }}
      style={disabled ? { opacity: 0.45 } : undefined}
    >
      {on ? <Icon name="check" size={13} tone="panel" weight={3} /> : null}
      <Txt tone={on ? "panel" : "fg"} className="text-[13.5px] font-bold">
        {label}
      </Txt>
    </Squish>
  );
}

/** 選ぶもの 1 つを 1 行で（名前が長いもの・説明が要るもの）。選んでいる行の右に ✓ */
export function RadioRow({ label, desc, on, onPress, accessibilityLabel, disabled }: { label: string; desc?: string; on: boolean; onPress: () => void; accessibilityLabel?: string; disabled?: boolean }) {
  return (
    <RowPress
      accessibilityRole="radio"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ checked: on, disabled: !!disabled }}
      aria-checked={on}
      disabled={disabled}
      onPress={() => {
        if (!on) feedback.tap();
        onPress();
      }}
      className="min-h-[50px] flex-row items-center gap-[12px] px-[16px] py-[11px]"
      style={disabled ? { opacity: 0.45 } : undefined}
    >
      <RowLine />
      <LabelBlock label={label} hint={desc} bold={on} />
      <View className="w-[22px] items-center">{on ? <Icon name="check" size={20} tone="accent" weight={2.8} /> : null}</View>
    </RowPress>
  );
}

/** カードの中の自由な中身（入力欄・並べた札・ボタンなど）。上に区切り線 */
export function Block({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <View className={`gap-[10px] px-[16px] py-[12px] ${className}`}>
      <RowLine />
      {children}
    </View>
  );
}

/** ボタンを横に並べる（折り返す） */
export function ButtonRow({ children }: { children: ReactNode }) {
  return <View className="flex-row flex-wrap gap-[8px]">{children}</View>;
}

/** まとまりの見出しを出すか（設定の画面は、上の見出しに名前が出ているので出さない） */
export const GroupTitle = createContext(true);

/**
 * 中身を自由に並べるカード（リレーの情報・アカウントを消す画面・広場の服など、行の形にしないもの）。
 * 設定の画面の中では見出しを出さない（GroupTitle）
 */
export function Group({ title, icon, children }: { title: string; icon: IconName; children: ReactNode }) {
  const showTitle = useContext(GroupTitle);
  return (
    <View className="mx-[16px] mb-[16px] gap-[10px] rounded-[16px] border border-line bg-panel px-[16px] py-[14px]">
      {showTitle ? (
        <View className="flex-row items-center gap-[8px]">
          <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-soft">
            <Icon name={icon} size={16} tone="accent" />
          </View>
          <Txt round accessibilityRole="header" className="text-[16px]">
            {title}
          </Txt>
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function Note({ children, tone = "sub" }: { children: ReactNode; tone?: "sub" | "hot" | "accent" }) {
  return (
    <Txt tone={tone} className="text-[12px] leading-[18px]">
      {children}
    </Txt>
  );
}

/** リレーにつながっているか（URL の表記ゆれをそろえて比べる） */
export function useIsConnected(): (url: string) => boolean {
  const list = useConnectedRelays();
  const set = useMemo(() => new Set(list), [list]);
  return useCallback(
    (url: string) => {
      try {
        return set.has(normalizeRelayUrl(url));
      } catch {
        return false;
      }
    },
    [set],
  );
}

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** リレーの 1 行（カードの中に並べる）。左につながりの印、名前を押すとリレーの情報、右に read / write の札と × */
export function RelayRow({
  url,
  label,
  connected,
  onLabelPress,
  onRemove,
}: {
  url: string;
  label?: string;
  connected: boolean;
  onLabelPress?: () => void;
  onRemove?: () => void;
}) {
  return (
    <View className="min-h-[50px] flex-row items-center gap-[10px] px-[16px] py-[8px]">
      <RowLine />
      {/* 点の色だけに頼らず、読み上げでも状態を出す */}
      <View accessible accessibilityLabel={connected ? t("接続中") : t("未接続")} className="w-[12px] items-center">
        <View className={`h-[9px] w-[9px] rounded-full ${connected ? "bg-[#3fb27f]" : "border-[1.5px] border-sub"}`} />
      </View>
      {/* 押すとリレーの情報（NIP-11）を開く */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("{host} の情報", { host: hostOf(url) })}
        onPress={() => router.push({ pathname: "/relay-info", params: { url } })}
        hitSlop={6}
        className="min-w-0 flex-1 gap-[1px]"
      >
        <Txt className="text-[14.5px]" numberOfLines={1}>
          {hostOf(url)}
        </Txt>
        <Txt tone="sub" className="text-[12px]">
          {connected ? t("接続中") : t("未接続")}
        </Txt>
      </Pressable>
      {label ? (
        // 押せる札は、まわりも押せるようにする（小さな札だけでは指で押しにくかった）
        <Pressable
          disabled={!onLabelPress}
          onPress={onLabelPress}
          hitSlop={8}
          accessibilityRole={onLabelPress ? "button" : "text"}
          accessibilityHint={onLabelPress ? t("押すと read / write / read+write を切り替えます") : undefined}
          className={`rounded-full px-[9px] py-[3px] ${onLabelPress ? "bg-soft" : "bg-chip"}`}
        >
          <Txt tone={onLabelPress ? "accent" : "sub"} className="text-[11.5px] font-bold">
            {label}
          </Txt>
        </Pressable>
      ) : null}
      {onRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("{url} を外す", { url })} hitSlop={10} onPress={onRemove} className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip">
          <Icon name="close" size={14} tone="sub" weight={2.4} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function isRelayUrl(s: string): boolean {
  return /^wss?:\/\/[^\s]+$/.test(s.trim());
}
