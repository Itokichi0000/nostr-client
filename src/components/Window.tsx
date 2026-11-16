import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSkin } from "@/theme/ThemeProvider";
import { Icon } from "./icons/Icon";
import { Txt } from "./Txt";
import { t } from "@/i18n";

type Props = {
  /** 上の見出し */
  title: string;
  /** 見出しの下の小さな補足（任意） */
  status?: string;
  /** 渡すと左上に戻るボタンを出す（重ねて開いた画面） */
  onClose?: () => void;
  /** 見出しの右に置く部品 */
  right?: ReactNode;
  /** 渡すと、真ん中の見出しの代わりに、戻るボタンのすぐ右へ左寄せで置く（DM の会話の相手のアイコンと名前など） */
  lead?: ReactNode;
  /** 見出しを出さない（空のヘッダーなど、画面が自分で上を描くとき） */
  bare?: boolean;
  children: ReactNode;
};

/** 画面の枠：上に見出し（ステータスバーの分をあける）、下にパネルの地の本体 */
export function Window({ title, status, onClose, right, lead, bare, children }: Props) {
  const insets = useSafeAreaInsets();
  const { pop, skin, line, chipLine } = useSkin();
  if (bare) return <View className="flex-1 bg-panel">{children}</View>;
  return (
    <View className="flex-1 bg-panel">
      {/* ポップ：見出しの下は太い線 */}
      <View className={pop ? "bg-panel" : "border-b border-line bg-panel"} style={pop ? { paddingTop: insets.top, borderBottomWidth: line, borderBottomColor: skin.ink } : { paddingTop: insets.top }}>
        {/* 高さは下限だけ（文字を大きくする設定で、見出しと補足の 2 行が下の線にはみ出さないように） */}
        <View className="min-h-[48px] flex-row items-center px-[8px] py-[4px]">
          <View className={lead ? "flex-row" : "w-[64px] flex-row"}>
            {onClose ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("戻る")}
                hitSlop={10}
                onPress={onClose}
                className="h-[36px] w-[36px] items-center justify-center rounded-full"
                style={({ pressed }) => [{ opacity: pressed ? 0.55 : 1 }, pop ? { borderWidth: chipLine, borderColor: skin.ink, backgroundColor: skin.hi.tab, width: 34, height: 34 } : null]}
              >
                <Icon name="chevron-left" size={pop ? 21 : 24} tone="fg" weight={pop ? 2.8 : undefined} />
              </Pressable>
            ) : null}
          </View>
          {lead ? (
            <View className="min-w-0 flex-1 flex-row items-center pl-[2px]">{lead}</View>
          ) : (
            <View className="flex-1 items-center">
              <Txt round accessibilityRole="header" className="text-center text-[16px]" numberOfLines={1}>
                {title}
              </Txt>
              {status ? (
                <Txt tone="sub" className="text-center text-[11px]" numberOfLines={1}>
                  {status}
                </Txt>
              ) : null}
            </View>
          )}
          <View className={lead ? "flex-row justify-end pl-[4px]" : "w-[64px] flex-row justify-end"}>{right}</View>
        </View>
      </View>
      <View className="flex-1">{children}</View>
    </View>
  );
}
