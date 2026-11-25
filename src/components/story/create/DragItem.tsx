// Kemuri を作る画面で、置いたもの（文字・ステッカー）を指で動かす。1 本指で動かす・2 本指で大きさと回転・ゴミ箱へ運ぶと消す・押すと直す。
// 動かしているあいだは React に描き直させない（React Native の Animated の値を直に変える）。離したときに 1 回だけ、新しい位置を親に渡す。
// 親が新しい位置で描き直したら（StoryLayers の PlacedBox が動く）、動きの値を元に戻す（useLayoutEffect。戻すのが先だと 1 コマ前の位置に戻って見える）
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Animated, PanResponder, View, type GestureResponderEvent } from "react-native";

import { feedback } from "@/lib/feedback";
import { applyGesture, centerOf, clampFactor, inTrash, isTap, pinchOf, touchAngle, touchDistance, type Placement } from "./storyEditMath";

export type DragState = "idle" | "move" | "trash";

type Props = {
  placement: Placement;
  /** 見本の大きさ（px） */
  area: { w: number; h: number };
  /** ステッカーは回さない */
  canRotate: boolean;
  label: string;
  onCommit: (next: Placement) => void;
  onDelete: () => void;
  onTap: () => void;
  /** 動かしはじめた・ゴミ箱の上に来た・離れた・終わった（親がゴミ箱を出す） */
  onDragState: (s: DragState) => void;
  children: ReactNode;
};

type Pt = { x: number; y: number };
const pts = (e: GestureResponderEvent): Pt[] => (e.nativeEvent.touches ?? []).slice(0, 2).map((t) => ({ x: t.pageX, y: t.pageY }));

export function DragItem({ placement, area, canRotate, label, onCommit, onDelete, onTap, onDragState, children }: Props) {
  const [pan] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));
  const [scale] = useState(() => new Animated.Value(1));
  const [turn] = useState(() => new Animated.Value(0));
  const [rotate] = useState(() => turn.interpolate({ inputRange: [-360, 360], outputRange: ["-360deg", "360deg"] }));
  // 手の動きのときに読む、いまの値（描くたびに PanResponder を作り直さない）
  const live = useRef({ placement, area, canRotate, onCommit, onDelete, onTap, onDragState });
  useEffect(() => {
    live.current = { placement, area, canRotate, onCommit, onDelete, onTap, onDragState };
  });
  const reset = () => {
    pan.setValue({ x: 0, y: 0 });
    scale.setValue(1);
    turn.setValue(0);
  };
  // 親が新しい位置で描き直したら、動きの値を戻す
  useLayoutEffect(() => {
    pan.setValue({ x: 0, y: 0 });
    scale.setValue(1);
    turn.setValue(0);
  }, [placement.x, placement.y, placement.scale, placement.rotate, pan, scale, turn]);

  // 手の動きのときだけ ref を読む（描くときには読まない）
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() => {
    // 1 回の手の動きのあいだの値
    const g = { dx: 0, dy: 0, factor: 1, turn: 0, startAt: 0, moved: false, trash: false, multi: false, base: { dist: 0, angle: 0 }, offset: { dx: 0, dy: 0 }, origin: { x: 0, y: 0 } };
    const setState = (s: DragState) => live.current.onDragState(s);
    const startPinch = (p: Pt[]) => {
      g.multi = true;
      g.base = { dist: touchDistance(p[0], p[1]), angle: touchAngle(p[0], p[1]) };
      // それまでの倍率・回転・動いた量を土台にして続ける
      g.offset = { dx: g.dx, dy: g.dy };
      g.origin = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
      g.base = { ...g.base, angle: g.base.angle - g.turn, dist: g.base.dist / g.factor };
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      // 動かしているあいだは、ほかの部品（画面を閉じる手の動きなど）に渡さない
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        g.dx = 0;
        g.dy = 0;
        g.factor = 1;
        g.turn = 0;
        g.startAt = Date.now();
        g.moved = false;
        g.trash = false;
        g.multi = false;
        const p = pts(e);
        if (p.length >= 2) startPinch(p);
      },
      onPanResponderMove: (e, s) => {
        const p = pts(e);
        const { placement: pl, area: ar, canRotate: rot } = live.current;
        if (p.length >= 2) {
          if (!g.multi) startPinch(p);
          const mid = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
          const { factor, turn: t } = pinchOf(g.base, { dist: touchDistance(p[0], p[1]), angle: touchAngle(p[0], p[1]) });
          g.factor = clampFactor(pl.scale, factor);
          g.turn = rot ? t : 0;
          g.dx = g.offset.dx + mid.x - g.origin.x;
          g.dy = g.offset.dy + mid.y - g.origin.y;
        } else if (!g.multi) {
          g.dx = s.dx;
          g.dy = s.dy;
        } else return; // 2 本指から 1 本に戻ったら、離すまでそのまま
        if (!g.moved && Math.hypot(g.dx, g.dy) + Math.abs(g.factor - 1) * 100 + Math.abs(g.turn) > 6) {
          g.moved = true;
          setState("move");
        }
        pan.setValue({ x: g.dx, y: g.dy });
        scale.setValue(g.factor);
        turn.setValue(g.turn);
        if (!g.moved) return;
        const c = centerOf(pl, ar, g.dx, g.dy);
        const over = !g.multi && inTrash(c.cx, c.cy, ar);
        if (over !== g.trash) {
          g.trash = over;
          if (over) feedback.snap();
          setState(over ? "trash" : "move");
        }
      },
      onPanResponderRelease: () => {
        const { placement: pl, area: ar, canRotate: rot, onCommit: commit, onDelete: del, onTap: tap } = live.current;
        setState("idle");
        if (!g.moved && !g.multi && isTap(g.dx, g.dy, Date.now() - g.startAt)) {
          reset();
          tap();
          return;
        }
        if (g.trash) {
          feedback.tap();
          del();
          return;
        }
        const next = applyGesture(pl, g, ar, rot);
        if (next.x === pl.x && next.y === pl.y && next.scale === pl.scale && next.rotate === pl.rotate) reset();
        else commit(next);
      },
      onPanResponderTerminate: () => {
        setState("idle");
        reset();
      },
    });
  });

  return (
    <Animated.View
      {...responder.panHandlers}
      accessibilityLabel={label}
      style={{ transform: [{ translateX: pan.x }, { translateY: pan.y }, { scale }, { rotate }] }}
    >
      {/* 中の部品（札・文字）が押す手の動きを取らないように */}
      <View pointerEvents="none">{children}</View>
    </Animated.View>
  );
}
