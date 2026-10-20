// 長押しメニューなどに使う、下から出るメニュー。どの画面からでも openSheet() で開く
import { Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { create } from "zustand";

import { feedback } from "@/lib/feedback";
import { ThemeScope, useTheme } from "@/theme/ThemeProvider";
import { DashedLine } from "../DashedLine";
import { Icon, type IconName } from "../icons/Icon";
import { StepOpen } from "../motion";
import { Txt, type Tone } from "../Txt";

export type SheetItem = {
  label: string;
  icon?: IconName;
  /** 文字とアイコンの色（既定 creme） */
  tone?: Tone;
  /** 説明（小さく dim で出す） */
  hint?: string;
  onPress: () => void;
};

type Sheet = {
  title: string;
  /** タイトルバーの左に出す状態表示（例: ■ note） */
  status?: string;
  /** 項目の上に出す自由な中身（絵文字の並びなど） */
  header?: React.ReactNode;
  items: SheetItem[];
};

const useSheet = create<{ sheet: Sheet | null }>()(() => ({ sheet: null }));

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

/** ルートに 1 つだけ置く */
export function ActionSheetHost() {
  const sheet = useSheet((s) => s.sheet);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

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
          style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)" }}
        />
        {sheet ? (
          <View style={{ position: "absolute", left: 10, right: 16, bottom: Math.max(insets.bottom, 12) + 6 }}>
            <StepOpen>
              <View
                accessibilityViewIsModal
                style={{
                  borderWidth: 3,
                  borderColor: colors.encre,
                  backgroundColor: colors.papier,
                  boxShadow: `6px 6px 0 ${colors.braise}`,
                  maxHeight: 520,
                }}
              >
                <View className="h-[30px] flex-row items-center border-b-[3px] border-encre px-[10px]">
                  <Txt tone="braise" className="flex-1 text-[12px]" numberOfLines={1}>
                    {sheet.status ?? "■ menu"}
                  </Txt>
                  <Txt className="flex-[2] text-center text-[14px]" numberOfLines={1}>
                    {sheet.title}
                  </Txt>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="閉じる"
                    hitSlop={12}
                    onPress={() => closeSheet()}
                    className="flex-1 items-end"
                  >
                    <Icon name="close" size={16} tone="dim" />
                  </Pressable>
                </View>
                {sheet.header ? (
                  <>
                    {sheet.header}
                    <DashedLine />
                  </>
                ) : null}
                <ScrollView bounces={false}>
                  {sheet.items.map((item, i) => (
                    <View key={`${item.label}-${i}`}>
                      {i > 0 ? <DashedLine /> : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={item.label}
                        onPress={() => closeSheet(item.onPress)}
                        style={({ pressed }) => ({
                          minHeight: 48,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 12,
                          paddingHorizontal: 14,
                          paddingVertical: 10,
                          backgroundColor: pressed ? colors.grid : "transparent",
                        })}
                      >
                        {item.icon ? <Icon name={item.icon} size={16} tone={item.tone ?? "creme"} /> : null}
                        <View className="flex-1 gap-[2px]">
                          <Txt tone={item.tone ?? "creme"} className="text-[14px]">
                            {item.label}
                          </Txt>
                          {item.hint ? (
                            <Txt tone="dim" className="text-[11px]" numberOfLines={1}>
                              {item.hint}
                            </Txt>
                          ) : null}
                        </View>
                      </Pressable>
                    </View>
                  ))}
                </ScrollView>
              </View>
            </StepOpen>
          </View>
        ) : null}
      </ThemeScope>
    </Modal>
  );
}
