import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";
import { Bitty } from "./Bitty";
import { StepOpen } from "./motion";
import { Txt } from "./Txt";

type Props = {
  /** 中央のファイル名風タイトル（例: home.feed） */
  title: string;
  /** 左の状態表示（例: ● live、⚡ 5 new、■ NIP-17）。braise で表示 */
  status?: string;
  /** フチに bitty を座らせる（ホームだけ） */
  bitty?: boolean;
  /** 渡すと右上の × が押せるようになる（重ねて開いた画面を閉じる） */
  onClose?: () => void;
  children: ReactNode;
};

/** 本体はすべてこのウィンドウの中に置く。encre の 3px 枠と、ぼかしなしの braise の影 */
export function Window({ title, status, bitty, onClose, children }: Props) {
  const { colors } = useTheme();

  return (
    <StepOpen style={{ flex: 1, minHeight: 0, marginTop: 4, marginRight: 18, marginBottom: 18, marginLeft: 12 }}>
      <View
        className="flex-1 border-[3px] border-encre bg-papier"
        style={{ boxShadow: `6px 6px 0 ${colors.braise}` }}
      >
        {bitty ? (
          // 見本では right: 26。パスバー右端の「n relays」に重ならないよう少し左に座らせる
          <View pointerEvents="none" style={{ position: "absolute", top: -33, right: 96 }}>
            <Bitty />
          </View>
        ) : null}

        <View className="h-[30px] flex-row items-center border-b-[3px] border-encre px-[10px]">
          <Txt tone="braise" className="flex-1 text-[12px]" numberOfLines={1}>
            {status ?? ""}
          </Txt>
          <Txt className="flex-1 text-center text-[14px]" numberOfLines={1}>
            {title}
          </Txt>
          {/* 右の −＋ は飾り。× は onClose があれば閉じるボタン */}
          {onClose ? (
            <View className="flex-1 flex-row items-center justify-end">
              <Txt tone="dim" className="text-[12px] tracking-[3.6px]" accessible={false}>
                −＋
              </Txt>
              <Pressable accessibilityRole="button" accessibilityLabel="閉じる" hitSlop={12} onPress={onClose}>
                {({ pressed }) => (
                  <Txt tone={pressed ? "encre" : "creme"} className="text-[12px]">
                    ×
                  </Txt>
                )}
              </Pressable>
            </View>
          ) : (
            <Txt tone="dim" className="flex-1 text-right text-[12px] tracking-[3.6px]" accessible={false}>
              −＋×
            </Txt>
          )}
        </View>

        <View className="flex-1">{children}</View>
      </View>
    </StepOpen>
  );
}
