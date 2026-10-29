// Web 版では何もしない。iPhone・Android の直し（と長押しの触覚）は pressableStyleFix.native.ts
import type { PressableProps } from "react-native";

type LongPress = NonNullable<PressableProps["onLongPress"]>;

/** 長押しが決まった瞬間に呼ぶもの。Web は触覚がないので覚えない */
export function setLongPressFeel(_fn: () => void) {}

/** 震わせない長押し。Web はそのまま返す */
export function quietLongPress<T extends LongPress>(fn: T): T {
  return fn;
}
