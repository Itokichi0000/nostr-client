// 長押しメニューなどに使う、下から出るメニュー。どの画面からでも openSheet() で開く。
// 出るときは下からばねで上がり、閉じるだけのとき（後ろの暗い地・✕・戻る）は下へすっと下がりながら後ろの暗い地が薄くなって消える（ぱっと消さない）。
// 項目を選んだときは、すぐ消して操作する（closeSheet）
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Modal, PanResponder, Platform, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { create } from "zustand";

import { useWindowInsets } from "@/hooks/useWindowInsets";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useWide } from "@/hooks/useWide";
import { feedback } from "@/lib/feedback";
import { armedAt, claims, commits, exitDuration, rubberBand, springVelocity } from "@/lib/gesturePhysics";
import { ThemeScope, useTheme } from "@/theme/ThemeProvider";
import { Icon, type IconName } from "../icons/Icon";
import { useTopHost } from "./hostStack";
import { CURVE, DURATION, PopIn, PressGlow, SPRING, usePressGlow } from "../motion";
import { Txt, type Tone } from "../Txt";
import { t } from "@/i18n";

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

/** id：開くたびに増える（続けて別のメニューを開いたとき、出てくる動きをやり直す）。instant：閉じる動きをせずにすぐ消す */
const useSheet = create<{ sheet: Sheet | null; id: number; instant: boolean }>()(() => ({ sheet: null, id: 0, instant: false }));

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
  useSheet.setState((s) => ({ sheet, id: s.id + 1, instant: false }));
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

/**
 * メニューを閉じる。閉じるだけのとき（後ろの暗い地・✕・戻る・Esc）は、下へすっと下がって消える（DURATION.dismiss）。
 * 項目を選んだとき（then があるとき）は、すぐ消して操作する。iPhone は閉じ終わりを待ってから操作するので、待たせないため。
 * Web 版（Mac アプリも）は、消えていくあいだも Modal がフォーカスを中に閉じこめ、消えたあと開いた元へフォーカスを戻すので、
 * 選んだ項目で開いた画面の入力欄（さがすなど）からフォーカスを奪っていた。instant：引いて閉じたときなど、もう画面の外へ動かしたもの
 */
export function closeSheet(then?: () => void, opts?: { instant?: boolean }) {
  afterClose = then ?? null;
  useSheet.setState({ sheet: null, instant: !!opts?.instant || !!then });
  if (then) setTimeout(runAfterClose, Platform.OS === "ios" ? 600 : 0);
}

/** はらって閉じる：見出しのあたりを下へ引くとメニューがついてきて、この距離を越えて離すと閉じる */
const DISMISS_AT = 90;

/**
 * はらって閉じたばかりの時刻（Web 版では、引いて離したときにブラウザの click も行に届くので、そのあいだの押すを捨てる）。
 * iPhone・Android は、引き取った時点で行の押すが取り消されるので捨てない（引いて戻したすぐあとの押しを捨てていた）
 */
let lastDragAt = 0;
const justDragged = () => Platform.OS === "web" && Date.now() - lastDragAt < 400;
const markDragged = () => {
  lastDragAt = Date.now();
};

/**
 * 下へ引いて閉じる動き。越えた瞬間に「カチッ」、越えて離すと下へ落ちて閉じる。越えなければばねで戻る。
 * - handlers：つまみと見出し。押しはじめからそのまま引ける
 * - body：項目の一覧。いちばん上までもどしてあるときだけ、下へはっきり動いたら引き取る（iPhone のシートと同じ。途中まで読んでいるときはスクロールのまま）
 */
function useSheetDrag(open: boolean) {
  const y = useSharedValue(0);
  const armed = useRef(false);
  const atTop = useRef(true);
  useEffect(() => {
    if (open) {
      y.set(0);
      atTop.current = true;
    }
  }, [open, y]);
  const [head, body] = useMemo(() => {
    // 手の動きのときだけ armed を読む（描くときには読まない）
    const moves = {
      onPanResponderMove: (_e: unknown, g: { dy: number }) => {
        // 下へは指どおり。上へはゴムのように少しだけ伸びる（ぴたっと止めない）
        y.set(g.dy > 0 ? g.dy : rubberBand(g.dy, 36, 0.3));
        const over = g.dy > 0 && armedAt(armed.current, g.dy, DISMISS_AT);
        if (over !== armed.current) {
          armed.current = over;
          if (over) feedback.snap();
        }
      },
      onPanResponderRelease: (_e: unknown, g: { dy: number; vy: number }) => {
        const felt = armed.current;
        armed.current = false;
        if (Math.abs(g.dy) > 6) markDragged();
        // 止まるはずの位置が境目をこえたら閉じる（短く速くはじいても閉じ、引いたまま上へはじき戻したら戻る）
        if (g.dy > 0 && commits(g.dy, g.vy, DISMISS_AT)) {
          // はじいて閉じたとき（境目の手前）も「コトッ」
          if (!felt) feedback.snap();
          // 指の速さのまま下へ抜ける
          const duration = exitDuration(600 - g.dy, g.vy, 120, 240);
          y.set(withTiming(600, { duration, easing: Easing.out(Easing.quad) }));
          // もう画面の外へ動かしたので、閉じる動きはしない。元の位置へは、次に開いたときに戻す（いま戻すと 1 コマだけ見える）
          setTimeout(() => closeSheet(undefined, { instant: true }), duration - 20);
        } else {
          // 離したときの速さを引き継いで戻る
          y.set(withSpring(0, { ...SPRING.settle, velocity: springVelocity(g.vy) }));
        }
      },
      onPanResponderTerminate: () => {
        armed.current = false;
        y.set(withSpring(0, SPRING.settle));
      },
    };
    return [
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        // 見出しの上で押しはじめたら、そのまま引けるように受け取る（閉じるボタンは、その中で先に受け取る）
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
        ...moves,
      }),
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        // 項目を押すのは項目に任せる。下へはっきり引いたときだけ、行より先に引き取る
        onMoveShouldSetPanResponderCapture: (_e, g) => atTop.current && g.dy > 0 && claims(g.dy, g.dx, 10, 1.5),
        onPanResponderTerminationRequest: () => false,
        ...moves,
      }),
    ];
  }, [y]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  const onBodyScroll = useMemo(
    () => (e: { nativeEvent: { contentOffset: { y: number } } }) => {
      atTop.current = e.nativeEvent.contentOffset.y <= 0;
    },
    [],
  );
  return { handlers: head.panHandlers, bodyHandlers: body.panHandlers, onBodyScroll, style };
}

function SheetRow({ item }: { item: SheetItem }) {
  const glow = usePressGlow();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.label}
      onPress={() => {
        // 下へ引いて閉じた指が、そのまま行を押したことにならないように（Web 版の click）
        if (justDragged()) return;
        closeSheet(item.onPress);
      }}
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

/**
 * 閉じたメニューも、下がりきるまで描く。返す sheet は出しているメニュー（閉じていくあいだも前のもの）、leaving は閉じていくあいだ。
 * 閉じていくあいだに別のメニューが開いたら、すぐそちらに替える（出てくる動きからやり直す）
 */
function useShownSheet(live: Sheet | null, id: number, instant: boolean) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState<{ sheet: Sheet; id: number } | null>(live ? { sheet: live, id } : null);
  const [leaving, setLeaving] = useState(false);
  if (live && shown?.sheet !== live) {
    setShown({ sheet: live, id });
    if (leaving) setLeaving(false);
  } else if (!live && shown && !leaving) {
    if (instant || reduced) setShown(null);
    else setLeaving(true);
  }
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, DURATION.dismiss);
    return () => clearTimeout(t);
  }, [leaving]);
  return { shown, leaving };
}

/** 閉じていく動き：0 → 1。下へ下がる（スマホ）・少し縮みながら薄くなる（パソコンの真ん中の小さな窓）、後ろの暗い地は薄くなる */
function useSheetExit(leaving: boolean) {
  const exit = useSharedValue(0);
  const height = useSharedValue(360);
  useEffect(() => {
    exit.set(leaving ? withTiming(1, { duration: DURATION.dismiss, easing: Easing.bezier(CURVE.in[0], CURVE.in[1], CURVE.in[2], CURVE.in[3]) }) : 0);
  }, [leaving, exit]);
  const backdrop = useAnimatedStyle(() => ({ opacity: 1 - exit.get() }));
  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: exit.get() * height.get() }] }));
  const shrink = useAnimatedStyle(() => ({ opacity: 1 - exit.get(), transform: [{ scale: 1 - 0.04 * exit.get() }] }));
  return { backdrop, slide, shrink, height };
}

/** ルートと、画面ごと重ねるシートの画面（ScreenOverlays）に置く。描くのはいちばん上のものだけ */
export function ActionSheetHost() {
  const top = useTopHost("sheet");
  const current = useSheet((s) => s.sheet);
  const id = useSheet((s) => s.id);
  const instant = useSheet((s) => s.instant);
  const { shown, leaving } = useShownSheet(top ? current : null, id, instant);
  const sheet = shown?.sheet ?? null;
  const exit = useSheetExit(leaving);
  const { colors } = useTheme();
  const insets = useWindowInsets();
  const { wide } = useWide();
  // シートの中に入力欄があるとき（合図の文など）、キーボードに隠れないよう下に余白を足す
  const keyboard = useKeyboardInset();
  // 画面より高くしない（小さな iPhone で絵文字を探す欄を打つと、見出しと閉じるボタンが画面の上にはみ出していた）
  const { height: windowHeight } = useWindowDimensions();
  const drag = useSheetDrag(!!sheet && !leaving);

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
        {/* 後ろの暗い地は、ふわっと暗くなり、閉じるときは薄くなって消える */}
        <Animated.View style={[{ flex: 1 }, exit.backdrop]}>
          <PopIn from={0} style={{ flex: 1 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("メニューを閉じる")}
              disabled={leaving}
              onPress={() => closeSheet()}
              style={{ flex: 1, backgroundColor: "rgba(10,6,24,0.45)" }}
            />
          </PopIn>
        </Animated.View>
        {sheet ? (
          // 広い画面（パソコン）では、下から出すかわりに真ん中に小さく出す。閉じていくあいだは押せない
          <Animated.View
            pointerEvents={leaving ? "none" : "box-none"}
            style={[
              wide
                ? { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" }
                : { position: "absolute", left: 0, right: 0, bottom: 0 },
              wide ? exit.shrink : exit.slide,
            ]}
          >
            {/* 開くたびに出てくる動きをやり直す（続けて別のメニューを開いたとき） */}
            <PopIn key={shown?.id} from={wide ? 12 : 60} spring={!wide} style={wide ? { width: 440 } : undefined}>
              <Animated.View
                onLayout={(e) => exit.height.set(e.nativeEvent.layout.height + 40)}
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
                      accessibilityLabel={t("閉じる")}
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
                {/* 項目の一覧も、いちばん上までもどしてあれば下へ引いて閉じられる（スマホ） */}
                <View {...(wide ? {} : drag.bodyHandlers)} style={{ flexShrink: 1, minHeight: 0 }}>
                  <ScrollView bounces={false} keyboardShouldPersistTaps="handled" onScroll={drag.onBodyScroll} scrollEventThrottle={32}>
                    {sheet.items.map((item, i) => (
                      <SheetRow key={`${item.label}-${i}`} item={item} />
                    ))}
                  </ScrollView>
                </View>
              </Animated.View>
            </PopIn>
          </Animated.View>
        ) : null}
      </ThemeScope>
    </Modal>
  );
}
