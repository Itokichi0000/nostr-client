import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "./icons/Icon";
import { useRetro } from "./retro/bevel";
import { RetroButton, RetroWindow } from "./retro/Retro";
import { Txt } from "./Txt";

type Props = {
  /** 上の見出し */
  title: string;
  /** 見出しの下の小さな補足（任意） */
  status?: string;
  /** 渡すと左上に戻るボタンを出す（重ねて開いた画面） */
  onClose?: () => void;
  /** 見出しの右に置く部品 */
  right?: ReactNode;
  /** 見出しを出さない（空のヘッダーなど、画面が自分で上を描くとき） */
  bare?: boolean;
  children: ReactNode;
};

/** 画面の枠：上に見出し（ステータスバーの分をあける）、下にパネルの地の本体 */
export function Window({ title, status, onClose, right, bare, children }: Props) {
  const insets = useSafeAreaInsets();
  const retro = useRetro();
  if (bare) return <View className="flex-1 bg-panel">{children}</View>;
  if (retro) {
    // Mac 版のレトロ表示：画面ごとに昔の Windows の窓にする（戻るは左の「← 戻る」）
    return (
      <RetroWindow title={status ? `${title} — ${status}` : title} shadow={false} onClose={onClose} closeLabel="閉じて戻る" style={{ flex: 1 }}>
        {onClose || right ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 3, paddingVertical: 4 }}>
            {onClose ? <RetroButton label="← 戻る" a11y="戻る" onPress={onClose} /> : null}
            <View style={{ flex: 1 }} />
            {right}
          </View>
        ) : null}
        <View className="flex-1 bg-panel" style={{ marginTop: 2 }}>
          {children}
        </View>
      </RetroWindow>
    );
  }
  return (
    <View className="flex-1 bg-panel">
      <View className="border-b border-line bg-panel" style={{ paddingTop: insets.top }}>
        <View className="h-[48px] flex-row items-center px-[8px]">
          <View className="w-[64px] flex-row">
            {onClose ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="戻る"
                hitSlop={10}
                onPress={onClose}
                className="h-[36px] w-[36px] items-center justify-center rounded-full"
                style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
              >
                <Icon name="chevron-left" size={24} tone="fg" />
              </Pressable>
            ) : null}
          </View>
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
          <View className="w-[64px] flex-row justify-end">{right}</View>
        </View>
      </View>
      <View className="flex-1">{children}</View>
    </View>
  );
}
