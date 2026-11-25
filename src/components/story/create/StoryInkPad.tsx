// Kemuri の見本の上にペンで描く。写真・地の上に、透明な紙（縦 16:9、storyEditMath.ts の INK_SHEET）を重ねて描く。
// 消しゴムは前の線を本当に消す（透明な紙なので、draw/InkLayers.tsx のマスク）。ひとつ戻す・太さ・色。
// 描いている線の点は ref に貯め、1 フレームに 1 回だけ描き直す（React に点ごとに描き直させない。draw/DrawPad.tsx と同じ考え）。
// 紙の外へ出たら紙の縁まで引いて線を終える（端に寄せない。CLAUDE.md 10-110 章）
import { useEffect, useRef, useState } from "react";
import { PanResponder, Pressable, ScrollView, View, type GestureResponderEvent } from "react-native";
import Svg from "react-native-svg";

import { InkLayers } from "@/components/draw/InkLayers";
import { edgePoint, INKS, MAX_POINTS, MAX_STROKES, WIDTHS, type Stroke } from "@/components/draw/ink";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { useTheme } from "@/theme/ThemeProvider";
import { INK_SHEET } from "./storyEditMath";

/** Kemuri のペンの色（白を先に。写真の上で見えやすい） */
const PEN_INKS = [INKS[1], INKS[0], ...INKS.slice(2)];

type Props = {
  /** 見本の大きさ（px） */
  area: { w: number; h: number };
  strokes: Stroke[];
  onChange: (next: Stroke[]) => void;
  onDone: () => void;
};

export function StoryInkPad({ area, strokes, onChange, onDone }: Props) {
  const { colors } = useTheme();
  const [color, setColor] = useState<string>(PEN_INKS[0].color);
  const [width, setWidth] = useState<number>(WIDTHS[1].width);
  const [eraser, setEraser] = useState(false);
  // いま描いている線（点は ref、描き直しは 1 フレームに 1 回）
  const [live, setLive] = useState<number[]>([]);
  const livePts = useRef<number[]>([]);
  const frame = useRef<number | null>(null);
  const tool = useRef({ color: color as string | null, width, area, strokes, onChange });
  useEffect(() => {
    tool.current = { color: eraser ? null : color, width: eraser ? Math.max(width, 28) : width, area, strokes, onChange };
  });
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  // 手の動きのときだけ ref を読む（描くときには読まない）
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() => {
    type Ev = GestureResponderEvent;
    const origin = { x: 0, y: 0 };
    const at = (e: Ev): [number, number] => {
      const k = INK_SHEET.w / Math.max(1, tool.current.area.w);
      return [(e.nativeEvent.pageX - origin.x) * k, (e.nativeEvent.pageY - origin.y) * k];
    };
    const inside = (x: number, y: number) => x >= 0 && y >= 0 && x <= INK_SHEET.w && y <= INK_SHEET.h;
    const redraw = () => {
      if (frame.current !== null) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        setLive([...livePts.current]);
      });
    };
    let liveTool = { color: null as string | null, width: 14 };
    const start = (x: number, y: number) => {
      liveTool = { color: tool.current.color, width: tool.current.width };
      livePts.current = [x, y];
      redraw();
    };
    const finish = () => {
      const pts = livePts.current;
      livePts.current = [];
      redraw();
      if (pts.length < 2) return;
      const s: Stroke = { pts, color: liveTool.color, width: liveTool.width };
      tool.current.onChange([...tool.current.strokes, s].slice(-MAX_STROKES));
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        origin.x = e.nativeEvent.pageX - e.nativeEvent.locationX;
        origin.y = e.nativeEvent.pageY - e.nativeEvent.locationY;
        const [x, y] = at(e);
        if (inside(x, y)) start(x, y);
      },
      onPanResponderMove: (e) => {
        const [x, y] = at(e);
        const pts = livePts.current;
        if (inside(x, y)) {
          if (pts.length === 0) start(x, y);
          else if (pts.length < MAX_POINTS * 2) {
            pts.push(x, y);
            redraw();
          }
          return;
        }
        if (pts.length === 0) return;
        const n = pts.length;
        const [ex, ey] = edgePoint(pts[n - 2], pts[n - 1], x, y, INK_SHEET.w, INK_SHEET.h);
        pts.push(ex, ey);
        finish();
      },
      onPanResponderRelease: finish,
      onPanResponderTerminate: finish,
    });
  });

  // 描いている途中の線も、消しゴムなら消して見せる（最後に足して InkLayers に渡す）
  const shown: Stroke[] = live.length >= 2 ? [...strokes, { pts: live, color: eraser ? null : color, width: eraser ? Math.max(width, 28) : width }] : strokes;
  const chip = (on: boolean) => ({ backgroundColor: on ? "#fff" : "rgba(0,0,0,0.45)" });
  return (
    <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
      {/* 紙（ここに描く） */}
      <View {...responder.panHandlers} accessibilityLabel={t("ペンで描くところ")} style={{ position: "absolute", top: 0, left: 0, width: area.w, height: area.h }}>
        <Svg width={area.w} height={area.h} viewBox={`0 0 ${INK_SHEET.w} ${INK_SHEET.h}`} preserveAspectRatio="none" pointerEvents="none">
          <InkLayers strokes={shown} paper={null} sheet={INK_SHEET} />
        </Svg>
      </View>
      {/* 道具：上に 1 段 */}
      <View className="absolute left-[8px] right-[8px] top-[8px] flex-row items-center gap-[6px]" pointerEvents="box-none">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("ひとつ戻す")}
          hitSlop={6}
          onPress={() => {
            if (strokes.length === 0) return;
            feedback.tap();
            onChange(strokes.slice(0, -1));
          }}
          className="h-[36px] w-[36px] items-center justify-center rounded-full"
          style={chip(false)}
        >
          <Icon name="corner-left" size={17} color={strokes.length ? "#fff" : "rgba(255,255,255,0.4)"} />
        </Pressable>
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: eraser }}
          aria-checked={eraser}
          accessibilityLabel={t("消しゴム")}
          onPress={() => {
            feedback.tap();
            setEraser(!eraser);
          }}
          className="h-[36px] items-center justify-center rounded-full px-[12px]"
          style={chip(eraser)}
        >
          <Txt maxFontSizeMultiplier={1} className="text-[13px] font-bold" style={{ color: eraser ? "#111" : "#fff" }}>
            {t("消しゴム")}
          </Txt>
        </Pressable>
        <View className="flex-1" />
        <Pressable accessibilityRole="button" accessibilityLabel={t("ペンを終える")} hitSlop={8} onPress={onDone} className="h-[36px] items-center justify-center rounded-full bg-accent px-[16px]">
          <Txt tone="panel" maxFontSizeMultiplier={1} className="text-[14px] font-bold">
            {t("完了")}
          </Txt>
        </Pressable>
      </View>
      {/* 太さと色：下に 1 段 */}
      <View className="absolute bottom-[10px] left-0 right-0 gap-[8px]" pointerEvents="box-none">
        <View className="flex-row justify-center gap-[8px]" pointerEvents="box-none">
          {WIDTHS.map((w) => {
            const on = width === w.width;
            return (
              <Pressable
                key={w.width}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                aria-checked={on}
                accessibilityLabel={t("太さ：{name}", { name: t(w.label) })}
                onPress={() => setWidth(w.width)}
                className="h-[34px] w-[34px] items-center justify-center rounded-full"
                style={chip(on)}
              >
                <View style={{ width: 4 + w.width / 3, height: 4 + w.width / 3, borderRadius: 99, backgroundColor: on ? "#111" : "#fff" }} />
              </Pressable>
            );
          })}
        </View>
        <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 12, flexGrow: 1, justifyContent: "center" }}>
          {PEN_INKS.map((ink) => {
            const on = !eraser && color === ink.color;
            return (
              <Pressable
                key={ink.color}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                aria-checked={on}
                accessibilityLabel={t("ペンの色：{name}", { name: t(ink.label) })}
                hitSlop={3}
                onPress={() => {
                  setEraser(false);
                  setColor(ink.color);
                }}
                style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: ink.color, borderWidth: on ? 3 : 2, borderColor: on ? colors.accent : "#fff" }}
              />
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}
