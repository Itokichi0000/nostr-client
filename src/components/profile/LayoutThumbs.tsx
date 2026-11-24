// プロフィールの形を選ぶ札：形ごとの小さな見本の絵（バナー・アイコン・名前・数の位置）と名前
import { Pressable, View } from "react-native";
import Svg, { Circle, Rect } from "react-native-svg";

import { feedback } from "@/lib/feedback";
import { PROFILE_LAYOUTS, type ProfileLayoutId } from "@/lib/profileLayout";
import { useTheme } from "@/theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { t } from "@/i18n";

// 絵は 72×100 で描き、出すときは縮める（5 つの札が 375 の幅で 1 段に収まるように）
const W = 72;
const H = 100;
const SHOW_W = 52;
const SHOW_H = Math.round((SHOW_W * H) / W);

/** 見本の絵。色はいまのテーマから（バナーは accent の淡い色） */
export function LayoutThumb({ id }: { id: ProfileLayoutId }) {
  const { colors } = useTheme();
  const banner = colors.accent;
  const line = colors.line;
  const sub = colors.sub;
  const panel = colors.panel;
  return (
    <Svg width={SHOW_W} height={SHOW_H} viewBox={`0 0 ${W} ${H}`}>
      <Rect x={0} y={0} width={W} height={H} rx={10} fill={colors.page} />
      {id === "card" ? (
        <>
          <Rect x={0} y={0} width={W} height={34} rx={10} fill={banner} opacity={0.75} />
          <Rect x={6} y={28} width={W - 12} height={64} rx={9} fill={panel} stroke={line} />
          <Circle cx={W / 2} cy={42} r={9} fill={sub} opacity={0.5} />
          <Rect x={22} y={56} width={28} height={5} rx={2.5} fill={sub} />
          <Rect x={12} y={66} width={W - 24} height={10} rx={4} fill={colors.soft} />
          <Rect x={12} y={80} width={W - 24} height={6} rx={3} fill={banner} opacity={0.6} />
        </>
      ) : id === "wide" ? (
        <>
          <Rect x={0} y={0} width={W} height={30} rx={10} fill={banner} opacity={0.75} />
          <Circle cx={17} cy={32} r={10} fill={sub} stroke={colors.page} strokeWidth={2.5} opacity={0.9} />
          <Rect x={7} y={48} width={34} height={5} rx={2.5} fill={sub} />
          <Rect x={7} y={57} width={52} height={3} rx={1.5} fill={line} />
          <Rect x={7} y={63} width={44} height={3} rx={1.5} fill={line} />
          <Rect x={7} y={71} width={18} height={4} rx={2} fill={sub} opacity={0.6} />
          <Rect x={29} y={71} width={18} height={4} rx={2} fill={sub} opacity={0.6} />
          <Rect x={7} y={82} width={W - 14} height={8} rx={4} fill={banner} opacity={0.6} />
        </>
      ) : id === "poster" ? (
        <>
          <Rect x={5} y={5} width={W - 10} height={56} rx={9} fill={banner} opacity={0.85} />
          <Rect x={5} y={36} width={W - 10} height={25} fill="#000000" opacity={0.25} />
          <Circle cx={17} cy={50} r={7} fill="#ffffff" opacity={0.9} />
          <Rect x={28} y={46} width={26} height={4} rx={2} fill="#ffffff" />
          <Rect x={28} y={53} width={16} height={3} rx={1.5} fill="#ffffff" opacity={0.75} />
          <Rect x={7} y={67} width={W - 14} height={9} rx={4} fill={colors.soft} />
          <Rect x={7} y={80} width={W - 14} height={3} rx={1.5} fill={line} />
          <Rect x={7} y={87} width={W - 14} height={7} rx={3.5} fill={banner} opacity={0.6} />
        </>
      ) : (
        <>
          <Rect x={5} y={5} width={W - 10} height={26} rx={7} fill={banner} opacity={0.75} />
          <Circle cx={17} cy={46} r={10} fill={sub} opacity={0.6} />
          <Rect x={32} y={41} width={9} height={6} rx={2} fill={sub} />
          <Rect x={45} y={41} width={9} height={6} rx={2} fill={sub} />
          <Rect x={58} y={41} width={9} height={6} rx={2} fill={sub} />
          <Rect x={7} y={61} width={30} height={5} rx={2.5} fill={sub} />
          <Rect x={7} y={70} width={52} height={3} rx={1.5} fill={line} />
          <Rect x={7} y={82} width={W - 14} height={8} rx={4} fill={banner} opacity={0.6} />
        </>
      )}
    </Svg>
  );
}

/**
 * 形を選ぶ札の並び。withOwner なら先頭に「本人に合わせる」（見る人の設定）。
 * label は読み上げの頭（「プロフィールの形」など）。自動の確認は「<label>：<名前>」で押す
 */
export function LayoutPicker<T extends string>({
  value,
  onChange,
  label,
  withOwner,
}: {
  value: T;
  onChange: (v: T) => void;
  label: string;
  withOwner?: boolean;
}) {
  const items: { id: string; name: string; desc: string }[] = [
    ...(withOwner ? [{ id: "owner", name: t("本人に合わせる"), desc: t("その人が選んだ形で見ます（選んでいない人は名刺）") }] : []),
    ...PROFILE_LAYOUTS,
  ];
  const current = items.find((i) => i.id === value) ?? items[0];
  return (
    <View className="gap-[8px]">
      <View className="flex-row flex-wrap gap-[6px]">
        {items.map((it) => {
          const on = it.id === value;
          return (
            <Pressable
              key={it.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              aria-checked={on}
              accessibilityLabel={t("{label}：{name}", { label, name: t(it.name) })}
              onPress={() => {
                feedback.tap();
                onChange(it.id as T);
              }}
              className="items-center gap-[4px]"
              style={{ width: SHOW_W + 4 }}
            >
              <View className={`overflow-hidden rounded-[12px] border-2 ${on ? "border-accent" : "border-line"}`}>
                {it.id === "owner" ? (
                  <View className="items-center justify-center bg-soft" style={{ width: SHOW_W, height: SHOW_H }}>
                    <Icon name="users" size={26} tone="accent" />
                  </View>
                ) : (
                  <LayoutThumb id={it.id as ProfileLayoutId} />
                )}
              </View>
              <Txt tone={on ? "accent" : "sub"} className="text-center text-[11px] font-bold leading-[14px]" numberOfLines={2}>
                {t(it.name)}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      <Txt tone="sub" className="text-[12px] leading-[17px]">
        {t(current.desc)}
      </Txt>
    </View>
  );
}
