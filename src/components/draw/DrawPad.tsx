// お絵かき（手描きの投稿）。指・マウスで線を描き（色 8 つ・太さ 3 つ・消しゴム・ひとつ戻す・全部消す・紙の色）、
// 描き終えたら PNG にして、投稿画面の添付に渡す（置き場所に上げるのは投稿画面の添付の道筋）。
// 描いているあいだは React に毎回描き直させない：いま描いている線の点は LiveInk に貯め、1 フレームに 1 回だけ、
// その線の部品（LiveStroke）だけを描き直す。描き終えた線は、線が増えたときだけ描き直す（InkLayer）
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Modal, PanResponder, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path, Rect } from "react-native-svg";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { useOverlayOpen } from "@/lib/overlay";
import { ThemeScope, useTheme } from "@/theme/ThemeProvider";
import { exportDrawing } from "./exportDrawing";
import { INKS, inkPath, MAX_POINTS, MAX_STROKES, PAPER, PAPERS, WIDTHS, type Drawn, type PaperId, type Stroke } from "./ink";
import { t } from "@/i18n";

/** ink.ts の inkPath と同じ丸め（小数 1 けた）。path の形を変えるときは inkPath と一緒に直す */
const r1 = (n: number) => Math.round(n * 10) / 10;

/** いま描いている線（点を貯め、1 フレームに 1 回だけ知らせる） */
class LiveInk {
  pts: number[] = [];
  color: string | null = null;
  width: number = WIDTHS[1].width;
  private version = 0;
  /**
   * 作りかけの path（inkPath と同じ形の「M…」と、点 1 から点 builtTo までの「Q…」）。点が増えたら、うしろに足すだけにする。
   * 前は 1 フレームごとに、それまでの点（4000 点まで）から path を全部作り直していた
   */
  private body = "";
  private builtTo = 0;
  private frame: ReturnType<typeof requestAnimationFrame> | null = null;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.version;
  /** いまの線の path（v は知らせの番号。番号が変わるたびに呼ぶ）。inkPath(this.pts) と同じ文字列を、足した点の分だけ作って返す */
  path(v: number): string {
    if (v < 0) return "";
    const pts = this.pts;
    const n = pts.length / 2;
    // 3 点より少ないときは、inkPath の形（点・直線）をそのまま使う
    if (n < 3) return inkPath(pts);
    if (!this.body) this.body = `M${r1(pts[0])} ${r1(pts[1])}`;
    // 点 i（1 から n - 2 まで）ごとに、次の点との中点まで 2 次曲線を足す（inkPath のループと同じ）
    for (let i = this.builtTo + 1; i < n - 1; i++) {
      const x = pts[i * 2];
      const y = pts[i * 2 + 1];
      const mx = (x + pts[i * 2 + 2]) / 2;
      const my = (y + pts[i * 2 + 3]) / 2;
      this.body += `Q${r1(x)} ${r1(y)} ${r1(mx)} ${r1(my)}`;
      this.builtTo = i;
    }
    return `${this.body}L${r1(pts[(n - 1) * 2])} ${r1(pts[(n - 1) * 2 + 1])}`;
  }
  private resetPath() {
    this.body = "";
    this.builtTo = 0;
  }
  private notify() {
    this.version += 1;
    for (const fn of [...this.listeners]) fn();
  }
  private schedule() {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.notify();
    });
  }
  start(x: number, y: number, color: string | null, width: number) {
    this.pts = [x, y];
    this.resetPath();
    this.color = color;
    this.width = width;
    this.notify();
  }
  add(x: number, y: number) {
    const n = this.pts.length;
    if (n === 0 || n / 2 >= MAX_POINTS) return;
    const dx = x - this.pts[n - 2];
    const dy = y - this.pts[n - 1];
    // 紙の上で 2 より近い点は捨てる（細かすぎる点で線が重くならないように）
    if (dx * dx + dy * dy < 4) return;
    this.pts.push(x, y);
    this.schedule();
  }
  /** 描き終えた線を返し、いまの線を空にする */
  end(): Stroke | null {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    const stroke = this.pts.length > 0 ? { pts: this.pts, color: this.color, width: this.width } : null;
    this.pts = [];
    this.resetPath();
    this.notify();
    return stroke;
  }
}

/** 描き終えた 1 本の線。線は描き終えたら変わらないので、path は 1 回だけ作る（線が増えるたびに全部の線の path を作り直さない） */
const InkStroke = memo(function InkStroke({ stroke, paper }: { stroke: Stroke; paper: string }) {
  const d = useMemo(() => inkPath(stroke.pts), [stroke.pts]);
  return <Path d={d} stroke={stroke.color ?? paper} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
});

/** 描き終えた線（線が増えたとき・紙の色を変えたときだけ描き直す） */
const InkLayer = memo(function InkLayer({ strokes, paper }: { strokes: Stroke[]; paper: string }) {
  return (
    <>
      {strokes.map((s, i) => (
        <InkStroke key={i} stroke={s} paper={paper} />
      ))}
    </>
  );
});

/** いま描いている線だけを、1 フレームに 1 回描き直す */
function LiveStroke({ ink, paper }: { ink: LiveInk; paper: string }) {
  const v = useSyncExternalStore(ink.subscribe, ink.snapshot, ink.snapshot);
  const d = ink.path(v);
  if (!d) return null;
  return <Path d={d} stroke={ink.color ?? paper} strokeWidth={ink.width} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
}

type Props = {
  visible: boolean;
  onClose: () => void;
  /** 描いた絵（PNG）を渡す。添付に足す・スタンプにするのは呼ぶ側 */
  onDone: (drawn: Drawn) => void;
  /** attach：投稿・返信・DM に添える絵（既定）。stamp：スタンプ（地は透明。紙の色・消しゴムはない） */
  mode?: "attach" | "stamp";
  /** 「描くところも見せる」のスイッチを出す（描く過程の再生。オンなら、線の順番を絵の中に入れる） */
  replay?: boolean;
};

export function DrawPad({ visible, onClose, onDone, mode, replay }: Props) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {visible ? (
        <ThemeScope>
          <Pad onClose={onClose} onDone={onDone} mode={mode} replay={replay} />
        </ThemeScope>
      ) : null}
    </Modal>
  );
}

function Pad({ onClose, onDone, mode = "attach", replay = false }: Omit<Props, "visible">) {
  const stamp = mode === "stamp";
  // 描く過程の再生：線の順番を絵の中に入れるか（スタンプには入れない）
  const [showProcess, setShowProcess] = useState(true);
  const withReplay = replay && !stamp;
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // 開いているあいだ、Esc で下の画面まで戻らないように
  useOverlayOpen(true);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [paperId, setPaperId] = useState<PaperId>("washi");
  const [ink, setInk] = useState<string>(INKS[0].color);
  const [penWidth, setPenWidth] = useState<number>(WIDTHS[1].width);
  const [eraser, setEraser] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paper = PAPERS.find((p) => p.id === paperId)?.color ?? PAPERS[0].color;
  const svgRef = useRef<Svg>(null);
  const [live] = useState(() => new LiveInk());

  // 紙の大きさ（四角）。道具の段のぶんをあけて、画面に収める
  const size = Math.max(200, Math.floor(Math.min(width - 24, height - insets.top - insets.bottom - (stamp ? 200 : withReplay ? 300 : 250), 620)));

  // 手の動きのときに読む、いまの道具（描くたびに PanResponder を作り直さない）
  const tool = useRef({ color: ink as string | null, width: penWidth, size });
  useEffect(() => {
    tool.current = { color: eraser ? null : ink, width: eraser ? Math.max(penWidth, 24) : penWidth, size };
  });

  const pan = useMemo(() => {
    const at = (e: { nativeEvent: { locationX?: number; locationY?: number } }) => {
      const s = tool.current.size;
      const x = Math.min(PAPER, Math.max(0, ((e.nativeEvent.locationX ?? 0) / s) * PAPER));
      const y = Math.min(PAPER, Math.max(0, ((e.nativeEvent.locationY ?? 0) / s) * PAPER));
      return [x, y] as const;
    };
    // 手の動きのときだけ tool を読む（描くときには読まない）
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      // 描いているあいだは、ほかの部品（シートを閉じる手の動きなど）に渡さない
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const [x, y] = at(e);
        live.start(x, y, tool.current.color, tool.current.width);
      },
      onPanResponderMove: (e) => {
        const [x, y] = at(e);
        live.add(x, y);
      },
      onPanResponderRelease: () => {
        const s = live.end();
        if (s) setStrokes((list) => [...list, s].slice(-MAX_STROKES));
      },
      onPanResponderTerminate: () => {
        const s = live.end();
        if (s) setStrokes((list) => [...list, s].slice(-MAX_STROKES));
      },
    });
  }, [live]);

  const close = () => {
    if (strokes.length === 0 || busy) return onClose();
    Alert.alert(t("描いた絵を捨てますか？"), undefined, [
      { text: t("やめる"), style: "cancel" },
      { text: t("捨てる"), style: "destructive", onPress: onClose },
    ]);
  };
  const clear = () => {
    if (strokes.length === 0) return;
    Alert.alert(t("全部消しますか？"), undefined, [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("全部消す"),
        style: "destructive",
        onPress: () => {
          feedback.snap();
          setStrokes([]);
        },
      },
    ]);
  };
  const undo = () => {
    if (strokes.length === 0) return;
    feedback.tap();
    setStrokes((list) => list.slice(0, -1));
  };
  const done = async () => {
    if (busy) return;
    if (strokes.length === 0) return setError(t("まだ何も描いていません"));
    setBusy(true);
    setError(null);
    try {
      const drawn = await exportDrawing(svgRef.current, strokes, paper, { transparent: stamp, replay: withReplay && showProcess });
      feedback.press();
      onDone(drawn);
    } catch (e) {
      feedback.error();
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    // Web 版：なぞっているあいだに、まわりの文字が選ばれないように
    <View className="flex-1 bg-page" style={[{ paddingTop: insets.top, paddingBottom: insets.bottom }, Platform.OS === "web" ? ({ userSelect: "none" } as object) : null]}>
      <View className="h-[52px] flex-row items-center gap-[8px] px-[12px]">
        <Pressable accessibilityRole="button" accessibilityLabel={t("お絵かきをやめる")} hitSlop={8} onPress={close} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip">
          <Icon name="close" size={18} tone="fg" />
        </Pressable>
        <Txt round className="flex-1 text-[17px]">
          {stamp ? t("スタンプを描く") : t("お絵かき")}
        </Txt>
        <Button
          label={busy ? t("書き出しています…") : stamp ? t("スタンプにする") : t("この絵を添付する")}
          icon={stamp ? "smile" : "image-plus"}
          variant="primary"
          size="sm"
          disabled={busy}
          onPress={() => void done()}
        />
      </View>

      <View className="flex-1 items-center justify-center px-[12px]">
        <View
          className="overflow-hidden rounded-[16px] border border-line"
          // スタンプは地が透明：紙を塗らず、うしろに淡い地を見せる（書き出す絵には入らない）
          style={[{ width: size, height: size, boxShadow: "0 4px 18px rgba(60,30,90,0.10)", backgroundColor: stamp ? colors.chip : undefined }, Platform.OS === "web" ? ({ cursor: "crosshair" } as object) : null]}
        >
          <Svg ref={svgRef} width={size} height={size} viewBox={`0 0 ${PAPER} ${PAPER}`}>
            {stamp ? null : <Rect x={0} y={0} width={PAPER} height={PAPER} fill={paper} />}
            <InkLayer strokes={strokes} paper={paper} />
            <LiveStroke ink={live} paper={paper} />
          </Svg>
          <View
            {...pan.panHandlers}
            style={[StyleSheet.absoluteFill, Platform.OS === "web" ? ({ touchAction: "none", userSelect: "none" } as object) : null]}
            accessibilityLabel={t("お絵かきの紙。指やマウスでなぞると線が引けます")}
          />
        </View>
        {error ? (
          <Txt tone="hot" className="pt-[8px] text-[12.5px]" accessibilityLiveRegion="polite">
            {error}
          </Txt>
        ) : null}
      </View>

      {/* 筆の色 */}
      <View className="flex-row flex-wrap justify-center gap-[8px] px-[12px] pt-[10px]" accessibilityRole="radiogroup" accessibilityLabel={t("筆の色")}>
        {INKS.map((c) => {
          const on = !eraser && ink === c.color;
          return (
            <Pressable
              key={c.color}
              accessibilityRole="radio"
              accessibilityLabel={t("筆の色：{name}", { name: t(c.label) })}
              accessibilityState={{ checked: on }}
              aria-checked={on}
              hitSlop={4}
              onPress={() => {
                feedback.tap();
                setInk(c.color);
                setEraser(false);
              }}
              className={`h-[34px] w-[34px] items-center justify-center rounded-full ${on ? "border-2 border-accent" : "border border-line"}`}
            >
              <View className="h-[24px] w-[24px] rounded-full" style={{ backgroundColor: c.color, borderWidth: c.color === "#ffffff" ? 1 : 0, borderColor: colors.line }} />
            </Pressable>
          );
        })}
      </View>

      {/* 太さ・消しゴム・ひとつ戻す・全部消す */}
      <View className="flex-row items-center justify-center gap-[6px] px-[12px] pt-[10px]">
        {WIDTHS.map((w) => {
          const on = penWidth === w.width;
          return (
            <Pressable
              key={w.width}
              accessibilityRole="radio"
              accessibilityLabel={t("筆の太さ：{name}", { name: t(w.label) })}
              accessibilityState={{ checked: on }}
              aria-checked={on}
              hitSlop={4}
              onPress={() => {
                feedback.tap();
                setPenWidth(w.width);
              }}
              className={`h-[36px] w-[40px] items-center justify-center rounded-full ${on ? "bg-soft" : "bg-chip"}`}
            >
              <View className={`rounded-full ${on ? "bg-accent" : "bg-sub"}`} style={{ width: 4 + w.width / 3, height: 4 + w.width / 3 }} />
            </Pressable>
          );
        })}
        <View className="h-[24px] w-px bg-line" />
        {/* スタンプは地が透明で、紙の色で塗る消しゴムが使えない（ひとつ戻す・全部消すで直す） */}
        {stamp ? null : (
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel={t("消しゴム")}
          accessibilityState={{ checked: eraser }}
          hitSlop={4}
          onPress={() => {
            feedback.tap();
            setEraser((v) => !v);
          }}
          className={`h-[36px] flex-row items-center gap-[4px] rounded-full px-[10px] ${eraser ? "bg-accent" : "bg-chip"}`}
        >
          <Txt tone={eraser ? "panel" : "fg"} className="text-[12.5px] font-bold">
            {t("消しゴム")}
          </Txt>
        </Pressable>
        )}
        <Pressable accessibilityRole="button" accessibilityLabel={t("ひとつ戻す")} hitSlop={4} disabled={strokes.length === 0} onPress={undo} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip" style={{ opacity: strokes.length === 0 ? 0.4 : 1 }}>
          <Icon name="corner-left" size={17} tone="fg" />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t("全部消す")} hitSlop={4} disabled={strokes.length === 0} onPress={clear} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip" style={{ opacity: strokes.length === 0 ? 0.4 : 1 }}>
          <Icon name="trash" size={17} tone="hot" />
        </Pressable>
      </View>

      {/* 紙の色（スタンプは地が透明なので出さない） */}
      {stamp ? (
        <Txt tone="sub" className="px-[16px] pb-[12px] pt-[10px] text-center text-[12px]">
          {t("地は透明になります。太めの線で大きく描くと、小さくしても見やすいです")}
        </Txt>
      ) : (
      <View className="flex-row items-center justify-center gap-[6px] px-[12px] pb-[12px] pt-[10px]" accessibilityRole="radiogroup" accessibilityLabel={t("紙の色")}>
        <Txt tone="sub" className="text-[12px]">
          {t("紙")}
        </Txt>
        {PAPERS.map((p) => {
          const on = paperId === p.id;
          return (
            <Pressable
              key={p.id}
              accessibilityRole="radio"
              accessibilityLabel={t("紙の色：{name}", { name: t(p.label) })}
              accessibilityState={{ checked: on }}
              aria-checked={on}
              hitSlop={4}
              onPress={() => {
                feedback.tap();
                setPaperId(p.id);
              }}
              className={`h-[32px] flex-row items-center gap-[6px] rounded-full px-[10px] ${on ? "border-2 border-accent" : "border border-line"}`}
            >
              <View className="h-[16px] w-[16px] rounded-full" style={{ backgroundColor: p.color, borderWidth: 1, borderColor: colors.line }} />
              <Txt className="text-[12.5px]">{t(p.label)}</Txt>
            </Pressable>
          );
        })}
      </View>
      )}

      {/* 描く過程の再生：線の順番を絵の中に入れるか */}
      {withReplay ? (
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel={t("描くところも見せる")}
          accessibilityHint={t("消しゴムで消した線も、再生では見えます")}
          accessibilityState={{ checked: showProcess }}
          aria-checked={showProcess}
          onPress={() => {
            feedback.tap();
            setShowProcess((v) => !v);
          }}
          className="mx-[16px] mb-[12px] flex-row items-center gap-[10px] rounded-[14px] bg-chip px-[12px] py-[8px]"
        >
          <Icon name="play" size={16} tone={showProcess ? "accent" : "sub"} />
          <View className="min-w-0 flex-1">
            <Txt className="text-[13px] font-bold">{t("描くところも見せる")}</Txt>
            <Txt tone="sub" className="text-[11.5px] leading-[16px]">
              {showProcess ? t("見る人が ▶ で、描いた順に再生できます。消しゴムで消した線も見えます") : t("絵だけを出します（描いた順は入れません）")}
            </Txt>
          </View>
          <Icon name={showProcess ? "check" : "close"} size={16} tone={showProcess ? "accent" : "sub"} />
        </Pressable>
      ) : null}
    </View>
  );
}
