// 一覧から行がなくなる・並びが変わるとき（自分の投稿を消した・ミュートした・会話をピン留めした・一覧から外した）、
// 行をぱっと消さずに、まわりの行がすっと詰まるようにする（iPhone の LayoutAnimation）。
// - 呼ぶのは本人の操作で行が消える・動く直前だけ（届いた投稿・読み込みでは呼ばない。スクロール中の一覧ががたつく）
// - FlashList は行を使い回すので、動かす前に prepareForLayoutAnimationRender を呼ぶ（registerLayoutList で登録した一覧）
// - iPhone だけ。Android の新しい作り（Fabric）の LayoutAnimation は落ちることがあったので使わない。Web は react-native-web が何もしない
// - 「視差効果を減らす」の人には動かさない
import { AccessibilityInfo, LayoutAnimation, Platform } from "react-native";

import { DURATION } from "@/components/motionTokens";

type Prepares = { prepareForLayoutAnimationRender: () => void };

const lists = new Set<() => Prepares | null | undefined>();
let reduced = false;
if (Platform.OS === "ios") {
  void AccessibilityInfo.isReduceMotionEnabled()
    .then((v) => {
      reduced = v;
    })
    .catch(() => {});
  AccessibilityInfo.addEventListener("reduceMotionChanged", (v) => {
    reduced = v;
  });
}

/** 一覧（FlashList）を登録する。get はいまの一覧を返す（ref.current）。戻り値で外す */
export function registerLayoutList(get: () => Prepares | null | undefined): () => void {
  lists.add(get);
  return () => {
    lists.delete(get);
  };
}

/** 次の描き直しで、消える行はふわっと薄くなり、残りの行はすっと詰まる */
export function animateNextLayout() {
  if (Platform.OS !== "ios" || reduced) return;
  for (const get of lists) {
    try {
      get()?.prepareForLayoutAnimationRender();
    } catch {
      // 一覧がもうない
    }
  }
  LayoutAnimation.configureNext({
    duration: DURATION.slide,
    create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
    update: { type: LayoutAnimation.Types.spring, springDamping: 0.86 },
    delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
  });
}
