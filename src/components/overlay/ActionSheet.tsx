// 長押しメニューなどに使う、下から出るメニュー。どの画面からでも openSheet() で開く
import { useEffect, useMemo, useRef } from "react";
import { Keyboard, Modal, PanResponder, Platform, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { create } from "zustand";

import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useWide } from "@/hooks/useWide";
import { feedback } from "@/lib/feedback";
import { ThemeScope, useTheme } from "@/theme/ThemeProvider";
import { Icon, type IconName } from "../icons/Icon";
import { useTopHost } from "./hostStack";
import { PopIn, PressGlow, SPRING, usePressGlow } from "../motion";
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
  // iPhone・Android では、Modal を出してもキーボードは下の画面の入力欄に残り、メニューがキーボードの分だけ持ち上がって
  // 上がはみ出していた（DM・投稿画面を打っているあいだに開いたとき）。メニューの中の入力欄は、出たあとに押せば出る
  if (Platform.OS !== "web") Keyboard.dismiss();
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

/** はらって閉じる：見出しのあたりを下へ引くとメニューがついてきて、この距離を越えて離すと閉じる */
const DISMISS_AT = 90;

/** 見出しのあたりを下へ引く動き。越えた瞬間に「カチッ」、越えて離すと下へ落ちて閉じる。越えなければばねで戻る */
function useSheetDrag(open: boolean) {
  const y = useSharedValue(0);
  const armed = useRef(false);
  useEffect(() => {
    if (open) y.set(0);
  }, [open, y]);
  const responder = useMemo(
    () =>
      // 手の動きのときだけ armed を読む（描くときには読まない）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        // 見出しの上で押しはじめたら、そのまま引けるように受け取る（閉じるボタンは、その中で先に受け取る）
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderMove: (_e, g) => {
          // 上へはゴムのように少しだけ
          y.set(g.dy > 0 ? g.dy : g.dy / 4);
          const over = g.dy > DISMISS_AT;
          if (over !== armed.current) {
            armed.current = over;
            if (over) feedback.snap();
          }
        },
        onPanResponderRelease: (_e, g) => {
          const felt = armed.current;
          armed.current = false;
          // はじいて閉じたとき（境目の手前）も「コトッ」
          if (g.dy > DISMISS_AT || (g.dy > 30 && g.vy > 1.1)) {
            if (!felt) feedback.snap();
            y.set(withTiming(600, { duration: 170 }));
            // 閉じたら元の位置に戻しておく（次に開いたとき、1 コマだけ下にずれて見えないように）
            setTimeout(() => {
              closeSheet();
              y.set(0);
            }, 150);
          } else {
            y.set(withSpring(0, SPRING.settle));
          }
        },
        onPanResponderTerminate: () => {
          armed.current = false;
          y.set(withSpring(0, SPRING.settle));
        },
      }),
    [y],
  );
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  return { handlers: responder.panHandlers, style };
}

/** メニューの 1 行。押すとふわっと塗られ、離すとゆっくり消える */
function SheetRow({ item }: { item: SheetItem }) {
  const glow = usePressGlow();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.label}
      onPress={() => closeSheet(item.onPress)}
      onPressIn={glow.onPressIn}
      onPressOut={glow.onPressOut}
      unstable_pressDelay={40}
      style={{
        minHeight: 50,
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        marginHorizontal: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 14,
      }}
    >
      <PressGlow glow={glow.glow} radius={14} />
      {/* 絵は View で包む（Web 版では、包んでいない svg の上に、押したときの地が描かれる） */}
      {item.icon ? (
        <View>
          <Icon name={item.icon} size={20} tone={item.tone ?? "fg"} />
        </View>
      ) : null}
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
  );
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
  // 画面より高くしない（小さな iPhone で絵文字を探す欄を打つと、見出しと閉じるボタンが画面の上にはみ出していた）
  const { height: windowHeight } = useWindowDimensions();
  const drag = useSheetDrag(!!sheet);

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
        {/* 後ろの暗い地は、ふわっと暗くなる */}
        <PopIn from={0} style={{ flex: 1 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="メニューを閉じる"
            onPress={() => closeSheet()}
            style={{ flex: 1, backgroundColor: "rgba(10,6,24,0.45)" }}
          />
        </PopIn>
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
            <PopIn from={wide ? 12 : 60} spring={!wide} style={wide ? { width: 440 } : undefined}>
              <Animated.View
                accessibilityViewIsModal
                style={[
                  {
                    borderTopLeftRadius: 22,
                    borderTopRightRadius: 22,
                    borderBottomLeftRadius: wide ? 22 : 0,
                    borderBottomRightRadius: wide ? 22 : 0,
                    backgroundColor: colors.panel,
                    paddingBottom: wide ? 12 : Math.max(insets.bottom, 12) + keyboard,
                    maxHeight: Math.min(560 + keyboard, windowHeight - insets.top - 8),
                    boxShadow: wide ? "0 18px 50px rgba(20,10,40,0.28)" : "0 -8px 30px rgba(20,10,40,0.18)",
                  },
                  wide ? null : drag.style,
                ]}
              >
                {/* つまみと見出しを下へ引くと、はらって閉じる（スマホ） */}
                {/* Web 版では、見出しの文字を選びはじめると引く動きが止まるので、文字を選べないようにする */}
                <View {...(wide ? {} : drag.handlers)} style={{ userSelect: "none" } as never}>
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
                </View>
                {/* 高さが足りないときは、上の中身（絵文字の一覧など）も縮める */}
                {sheet.header ? (
                  <View className="px-[8px] pb-[6px]" style={{ flexShrink: 1, minHeight: 0 }}>
                    {sheet.header}
                  </View>
                ) : null}
                <ScrollView bounces={false} keyboardShouldPersistTaps="handled">
                  {sheet.items.map((item, i) => (
                    <SheetRow key={`${item.label}-${i}`} item={item} />
                  ))}
                </ScrollView>
              </Animated.View>
            </PopIn>
          </View>
        ) : null}
      </ThemeScope>
    </Modal>
  );
}
