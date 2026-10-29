// iPhone・Android で、Pressable の関数の style（style={({ pressed }) => …}）が丸ごと消えるのを直す。
//
// NativeWind（react-native-css-interop 0.2）は native では、すべての Pressable を自分の部品で包み、
// className と style をまとめて 1 つの style にする。そのとき関数の style を「ふつうの style の値」として
// `{ ...関数 }` で写すので、中身のない `{}` になり、元の関数を上書きしていた。
// 下から出るメニューの行・炎の投稿ボタン・Button（作る・贈る・もう一度）など 70 か所あまりが、
// iPhone でだけ並び・余白・色を失い、ボタンが見えない・アイコンと文字が縦に並ぶ崩れになっていた（2026-10-28 本人の報告）。
// Web 版は別の作り（web/api）で、関数の style だけなら崩れないので触らない（pressableStyleFix.ts は何もしない）。
//
// ここでは Pressable の包みを差し替え、関数の style は className の計算から外して受け取り、
// 押した状態ごとに「className から作った style」と重ねて Pressable に渡す。
//
// あわせて、長押しが決まった瞬間に震わせる（setLongPressFeel で lib/feedback.ts が渡す）。長押しは 48 か所あまりあり、
// 1 つずつ書くと書き忘れるので、ここで全部の Pressable に付ける。押しているあいだ止めるだけの長押し（けむりを見る画面）は
// quietLongPress で包んだものを渡すと震わせない。
import { createElement, forwardRef, type ComponentProps, type ComponentType, type Ref } from "react";
import { Pressable, type PressableStateCallbackType, type StyleProp, type View, type ViewStyle } from "react-native";
// 先に既定の部品（Pressable など）を登録させる。あとから読み込まれると、ここで差し替えたものが上書きされる
import "react-native-css-interop/dist/runtime/components";
import { cssInterop, interopComponents } from "react-native-css-interop/dist/runtime/native/api";

type PressableProps = ComponentProps<typeof Pressable>;
type StyleFn = (state: PressableStateCallbackType) => StyleProp<ViewStyle>;
type LongPress = NonNullable<PressableProps["onLongPress"]>;

let longPressFeel: (() => void) | null = null;
const quiet = new WeakSet<object>();

/** 長押しが決まった瞬間に呼ぶもの（lib/feedback.ts の feedback.thud） */
export function setLongPressFeel(fn: () => void) {
  longPressFeel = fn;
}

/** 震わせない長押し（押しているあいだ止めるだけのもの）。包んだ関数をそのまま onLongPress に渡す */
export function quietLongPress<T extends LongPress>(fn: T): T {
  quiet.add(fn);
  return fn;
}

/** 長押しの前に震わせる。震わせないもの・長押しのないものはそのまま */
function withFeel(onLongPress: PressableProps["onLongPress"]): PressableProps["onLongPress"] {
  if (!onLongPress || quiet.has(onLongPress)) return onLongPress;
  return (e) => {
    longPressFeel?.();
    onLongPress(e);
  };
}

/** className から計算された style（style）と、押した状態で変わる style（pressStyle）を重ねる */
const Merged = forwardRef(function PressableWithStyleFn(
  { pressStyle, style, ...rest }: PressableProps & { pressStyle?: StyleFn },
  ref: Ref<View>,
) {
  const merged = pressStyle ? (state: PressableStateCallbackType) => [style as StyleProp<ViewStyle>, pressStyle(state)] : style;
  // cssInterop: false で NativeWind の包みを通さず、元の Pressable を描く。NativeWind は JSX だけでなく、
  // アプリの中の createElement も自分の包み（createInteropElement）に書き換えるので、付けないとここが自分自身に戻ってくる
  return createElement(Pressable, { ...rest, ref, style: merged, cssInterop: false } as PressableProps);
});

const Styled = cssInterop(Merged, { className: "style" }) as ComponentType<PressableProps & { pressStyle?: StyleFn; ref?: Ref<View> }>;

const Fixed = forwardRef(function PressableFixed(props: PressableProps, ref: Ref<View>) {
  const { style, onLongPress, ...rest } = props;
  const feel = withFeel(onLongPress);
  // 関数でない style はそのまま（いままでと同じ計算）。部品の形を変えないよう、どちらも Styled で描く
  if (typeof style === "function") return createElement(Styled, { ...rest, onLongPress: feel, ref, pressStyle: style as StyleFn });
  return createElement(Styled, { ...rest, style, onLongPress: feel, ref });
});
Fixed.displayName = "CssInterop.Pressable";

interopComponents.set(Pressable, Fixed as ComponentType<object>);
