// 長押しメニューなどに使う、下から出るメニュー。どの画面からでも openSheet() で開く
import { Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { create } from "zustand";

import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useWide } from "@/hooks/useWide";
import { feedback } from "@/lib/feedback";
import { ThemeScope, useTheme } from "@/theme/ThemeProvider";
import { Icon, type IconName } from "../icons/Icon";
import { useTopHost } from "./hostStack";
import { PopIn } from "../motion";
import { Txt, type Tone } from "../Txt";

export type SheetItem = {
  label: string;
  icon?: IconName;
  /** 文字とアイコンの色（既定 fg） */
  tone?: Tone;
  /** 説明（小さく sub で出す） */
  hint?: string;
  onPress: () => void;
};

type Sheet = {
  title: string;
  /** 項目の上に出す自由な中身（絵文字の並びなど） */
  header?: React.ReactNode;
  items: SheetItem[];
};

const useSheet = create<{ sheet: Sheet | null }>()(() => ({ sheet: null }));

/** メニューを開いているか（Esc で戻る操作と重ならないように） */
export function isSheetOpen(): boolean {
  return useSheet.getState().sheet !== null;
}

/** メニューが開いているか（けむりを見る画面は、開いているあいだ止める） */
export const useSheetOpen = () => useSheet((s) => s.sheet !== null);

export function openSheet(sheet: Sheet) {
  feedback.tap();
  useSheet.setState({ sheet });
}

/**
 * メニューが閉じ終わってから行う操作。iOS では Modal が閉じきる前に共有シートや確認のダイアログを出すと
 * 表示されないことがあるため、閉じ終わり（onDismiss）を待つ。届かなかったときのために時間でも実行する
 */
let afterClose: (() => void) | null = null;

function runAfterClose() {
  const fn = afterClose;
  afterClose = null;
  fn?.();
}

export function closeSheet(then?: () => void) {
  afterClose = then ?? null;
  useSheet.setState({ sheet: null });
  if (then) setTimeout(runAfterClose, Platform.OS === "ios" ? 600 : 0);
}

/** ルートと、画面ごと重ねるシートの画面（ScreenOverlays）に置く。描くのはいちばん上のものだけ */
export function ActionSheetHost() {
  const top = useTopHost("sheet");
  const current = useSheet((s) => s.sheet);
  const sheet = top ? current : null;
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { wide } = useWide();
  // シートの中に入力欄があるとき（合図の文など）、キーボードに隠れないよう下に余白を足す
  const keyboard = useKeyboardInset();

  return (
    <Modal
      visible={!!sheet}
      transparent
      animationType="none"
      onRequestClose={() => closeSheet()}
      onDismiss={runAfterClose}
      statusBarTranslucent
    >
      <ThemeScope>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="メニューを閉じる"
          onPress={() => closeSheet()}
          style={{ flex: 1, backgroundColor: "rgba(10,6,24,0.45)" }}
        />
        {sheet ? (
          // 広い画面（パソコン）では、下から出すかわりに真ん中に小さく出す
          <View
            pointerEvents="box-none"
            style={
              wide
                ? { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" }
                : { position: "absolute", left: 0, right: 0, bottom: 0 }
            }
          >
            <PopIn from={wide ? 12 : 40} style={wide ? { width: 440 } : undefined}>
              <View
                accessibilityViewIsModal
                style={{
                  borderTopLeftRadius: 22,
                  borderTopRightRadius: 22,
                  borderBottomLeftRadius: wide ? 22 : 0,
                  borderBottomRightRadius: wide ? 22 : 0,
                  backgroundColor: colors.panel,
                  paddingBottom: wide ? 12 : Math.max(insets.bottom, 12) + keyboard,
                  maxHeight: 560 + keyboard,
                  boxShadow: wide ? "0 18px 50px rgba(20,10,40,0.28)" : "0 -8px 30px rgba(20,10,40,0.18)",
                }}
              >
                <View className="items-center pt-[8px]">
                  <View className="h-[5px] w-[40px] rounded-full bg-line" />
                </View>
                <View className="flex-row items-center px-[16px] pb-[6px] pt-[10px]">
                  <Txt round className="flex-1 text-[15px]" numberOfLines={1}>
                    {sheet.title}
                  </Txt>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="閉じる"
                    hitSlop={12}
                    onPress={() => closeSheet()}
                    className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip"
                  >
                    <Icon name="close" size={16} tone="sub" />
                  </Pressable>
                </View>
                {sheet.header ? <View className="px-[8px] pb-[6px]">{sheet.header}</View> : null}
                <ScrollView bounces={false}>
                  {sheet.items.map((item, i) => (
                    <Pressable
                      key={`${item.label}-${i}`}
                      accessibilityRole="button"
                      accessibilityLabel={item.label}
                      onPress={() => closeSheet(item.onPress)}
                      style={({ pressed }) => ({
                        minHeight: 50,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 14,
                        marginHorizontal: 8,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderRadius: 14,
                        backgroundColor: pressed ? colors.chip : "transparent",
                      })}
                    >
                      {item.icon ? <Icon name={item.icon} size={20} tone={item.tone ?? "fg"} /> : null}
                      <View className="flex-1 gap-[2px]">
                        <Txt tone={item.tone ?? "fg"} className="text-[15px]">
                          {item.label}
                        </Txt>
                        {item.hint ? (
                          <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
                            {item.hint}
                          </Txt>
                        ) : null}
                      </View>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            </PopIn>
          </View>
        ) : null}
      </ThemeScope>
    </Modal>
  );
}
