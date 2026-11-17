// ドット絵のエディタ（全画面）。16×16・32×32 のマス目を、指・マウスでなぞって塗る：色 15・ペン・消しゴム・バケツ・ひとつ戻す・全部消す・地の色。
// 描き終えたら、1 マスを整数倍に広げた PNG（512px 四方）にして呼んだ側に渡す（添付に足す・置くのは呼んだ側の道筋）。
// PNG は自分で組み立てる（lib/pngEncode.ts）ので、iPhone でも Web でも同じ絵になり、ぼやけない。
// 塗っているあいだは React に毎回描き直させない：マスは Board に持ち、1 フレームに 1 回だけ、マスの絵（PixelLayer）だけを描き直す。
// 描きかけは端末に残し、誤って閉じても次に開くと続きから描ける（pixelDraft.ts）
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Modal, PanResponder, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path, Rect } from "react-native-svg";

import { Button } from "@/components/Button";
import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { useOverlayOpen } from "@/lib/overlay";
import type { PickedMedia } from "@/lib/upload";
import { ThemeScope, useTheme } from "@/theme/ThemeProvider";
import { cellPaths, emptyCells, floodFill, isBlank, paintLine, PIXEL_COLORS, PIXEL_GROUNDS, PIXEL_SIZES, pixelPng, resizeCells, type PixelGround, type PixelSize } from "./pixelArt";
import { clearPixelDraft, loadPixelDraft, savePixelDraft } from "./pixelDraft";
import { pngBytesMedia } from "./pixelMedia";

/** ひとつ戻せる回数 */
const MAX_UNDO = 40;

/** マス目（塗るたびに書き換える）。知らせは 1 フレームに 1 回 */
class Board {
  cells: Uint8Array;
  size: PixelSize;
  private history: { cells: Uint8Array; size: PixelSize }[] = [];
  private touched = false;
  private version = 0;
  private built = -1;
  private paths: { color: number; d: string }[] = [];
  private frame: ReturnType<typeof requestAnimationFrame> | null = null;
  private listeners = new Set<() => void>();
  constructor(size: PixelSize, cells?: Uint8Array) {
    this.size = size;
    this.cells = cells ?? emptyCells(size);
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.version;
  /** いまの絵の形（v は知らせの番号。番号が変わったときだけ作り直す） */
  shapes(v: number) {
    if (this.built !== v) {
      this.paths = cellPaths(this.cells, this.size);
      this.built = v;
    }
    return this.paths;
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
  /** 塗りはじめ（戻せるように、いまの絵を覚える） */
  begin() {
    this.history.push({ cells: this.cells.slice(), size: this.size });
    if (this.history.length > MAX_UNDO) this.history.shift();
    this.touched = false;
  }
  paint(x0: number, y0: number, x1: number, y1: number, color: number) {
    if (!paintLine(this.cells, this.size, x0, y0, x1, y1, color)) return;
    this.touched = true;
    this.schedule();
  }
  fill(x: number, y: number, color: number) {
    if (!floodFill(this.cells, this.size, x, y, color)) return;
    this.touched = true;
    this.schedule();
  }
  /** 塗り終わり。何も変わらなかったら、覚えた絵は捨てる。変わったら true */
  end(): boolean {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    if (!this.touched) this.history.pop();
    else this.notify();
    return this.touched;
  }
  /** 絵をまるごと替える（全部消す・マス目の数を変える）。戻せる */
  replace(size: PixelSize, cells: Uint8Array) {
    this.begin();
    this.size = size;
    this.cells = cells;
    this.touched = true;
    this.notify();
  }
  get canUndo() {
    return this.history.length > 0;
  }
  undo(): boolean {
    const prev = this.history.pop();
    if (!prev) return false;
    this.cells = prev.cells;
    this.size = prev.size;
    this.notify();
    return true;
  }
}

/** 塗ったマス（塗っているあいだ、1 フレームに 1 回ここだけ描き直す） */
const PixelLayer = memo(function PixelLayer({ board }: { board: Board }) {
  const v = useSyncExternalStore(board.subscribe, board.snapshot, board.snapshot);
  return (
    <>
      {board.shapes(v).map((p) => (
        <Path key={p.color} d={p.d} fill={PIXEL_COLORS[p.color - 1].color} />
      ))}
    </>
  );
});

/** 透明な地のうしろの市松模様と、マス目の線（書き出す絵には入らない） */
const Ground = memo(function Ground({ size, color, line }: { size: number; color: string | null; line: string }) {
  const checker = useMemo(() => {
    if (color) return "";
    let d = "";
    for (let y = 0; y < size * 2; y++) for (let x = y % 2; x < size * 2; x += 2) d += `M${x / 2} ${y / 2}h.5v.5h-.5z`;
    return d;
  }, [size, color]);
  const grid = useMemo(() => {
    let d = "";
    for (let i = 1; i < size; i++) d += `M${i} 0V${size}M0 ${i}H${size}`;
    return d;
  }, [size]);
  return (
    <>
      <Rect x={0} y={0} width={size} height={size} fill={color ?? "#ffffff"} />
      {checker ? <Path d={checker} fill="#e7e3ee" /> : null}
      <Path d={grid} stroke={line} strokeOpacity={0.55} strokeWidth={size / 600} fill="none" />
    </>
  );
});

type Tool = "pen" | "eraser" | "fill";

const TOOLS: { id: Tool; label: string; icon: IconName }[] = [
  { id: "pen", label: "ペン", icon: "pencil" }, // i18n-ignore
  { id: "eraser", label: "消しゴム", icon: "minus" }, // i18n-ignore
  { id: "fill", label: "バケツ", icon: "layers" }, // i18n-ignore
];

type Props = {
  visible: boolean;
  onClose: () => void;
  /** 描いた絵（PNG）を渡す。添付に足すのは呼ぶ側 */
  onDone: (media: PickedMedia) => void;
  /** 描きかけを残すアカウント */
  owner?: string | null;
};

export function PixelPad({ visible, onClose, onDone, owner = null }: Props) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {visible ? (
        <ThemeScope>
          <Pad onClose={onClose} onDone={onDone} owner={owner} />
        </ThemeScope>
      ) : null}
    </Modal>
  );
}

function Pad({ onClose, onDone, owner }: Required<Omit<Props, "visible">>) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // 開いているあいだ、Esc で下の画面まで戻らないように
  useOverlayOpen(true);
  // 端末に残した描きかけ（開いたときに 1 回だけ読む）
  const [saved] = useState(() => loadPixelDraft(owner));
  const [board] = useState(() => new Board(saved?.size ?? 16, saved?.cells));
  const [ground, setGround] = useState<PixelGround>(saved?.ground ?? "white");
  const [restored, setRestored] = useState(!!saved);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 塗り終えた・戻した・マス目を変えたときだけ、道具の段を描き直す（塗っているあいだは PixelLayer だけ）
  const [, setRev] = useState(0);
  const bump = () => setRev((n) => n + 1);
  const size = board.size;

  // 描きかけを端末に残す（塗り終えて 0.4 秒。塗るたびには書かない）。閉じるときは、すぐ残す
  const dirty = useRef(false);
  const finished = useRef(false);
  const groundRef = useRef(ground);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current || finished.current) return;
    dirty.current = false;
    savePixelDraft(owner, { size: board.size, ground: groundRef.current, cells: board.cells });
  };
  const touch = () => {
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 400);
  };
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
    groundRef.current = ground;
  });
  useEffect(() => () => flushRef.current(), []);

  // マス目の大きさ（画面に出す px）。1 マスが整数の px になるようにそろえ、道具の段のぶんをあける
  const room = Math.min(width - 24, height - insets.top - insets.bottom - 330, 560);
  const cell = Math.max(4, Math.floor(room / size));
  const disp = cell * size;

  // 手の動きのときに読む、いまの道具（塗るたびに PanResponder を作り直さない）
  const hand = useRef({ tool, color, disp });
  useEffect(() => {
    hand.current = { tool, color, disp };
  });
  // なぞっている途中の、ひとつ前のマス
  const last = useRef<readonly [number, number] | null>(null);
  const pan = useMemo(() => {
    const at = (e: { nativeEvent: { locationX?: number; locationY?: number } }) => {
      const k = board.size / hand.current.disp;
      return [Math.floor((e.nativeEvent.locationX ?? 0) * k), Math.floor((e.nativeEvent.locationY ?? 0) * k)] as const;
    };
    const finish = () => {
      last.current = null;
      if (!board.end()) return;
      dirty.current = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => flushRef.current(), 400);
      setRestored(false);
      setError(null);
      setRev((n) => n + 1);
    };
    // 手の動きのときだけ hand を読む（描くときには読まない）
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      // 塗っているあいだは、ほかの部品（シートを閉じる手の動きなど）に渡さない
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const [x, y] = at(e);
        const { tool: tl, color: c } = hand.current;
        board.begin();
        if (tl === "fill") board.fill(x, y, c);
        else board.paint(x, y, x, y, tl === "eraser" ? 0 : c);
        last.current = [x, y];
      },
      onPanResponderMove: (e) => {
        const { tool: tl, color: c } = hand.current;
        const prev = last.current;
        if (!prev || tl === "fill") return;
        const [x, y] = at(e);
        if (x === prev[0] && y === prev[1]) return;
        board.paint(prev[0], prev[1], x, y, tl === "eraser" ? 0 : c);
        last.current = [x, y];
      },
      onPanResponderRelease: finish,
      onPanResponderTerminate: finish,
    });
  }, [board]);

  const blank = isBlank(board.cells);
  const close = () => {
    if (busy) return;
    // 描きかけは残す（次に開くと続きから）。捨てるときは「全部消す」
    flush();
    onClose();
  };
  const clear = () => {
    if (blank) return;
    Alert.alert(t("全部消しますか？"), undefined, [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("全部消す"),
        style: "destructive",
        onPress: () => {
          feedback.snap();
          board.replace(board.size, emptyCells(board.size));
          setRestored(false);
          if (timer.current) clearTimeout(timer.current);
          dirty.current = false;
          clearPixelDraft(owner);
          bump();
        },
      },
    ]);
  };
  const undo = () => {
    if (!board.undo()) return;
    feedback.tap();
    touch();
    bump();
  };
  const resize = (next: PixelSize) => {
    if (next === board.size) return;
    const go = () => {
      feedback.tap();
      board.replace(next, resizeCells(board.cells, board.size, next));
      touch();
      bump();
    };
    // 細かくするとき（16 → 32）は絵が変わらない。粗くするとき（32 → 16）は、細かいところが消える
    if (next > board.size || blank) return go();
    Alert.alert(t("マス目を {n}×{n} にしますか？", { n: next }), t("細かいところは消えます（ひとつ戻すで戻せます）"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("変える"), onPress: go },
    ]);
  };
  const done = () => {
    if (busy) return;
    if (blank) return setError(t("まだ何も描いていません"));
    setBusy(true);
    setError(null);
    try {
      const { bytes, width: w, height: h } = pixelPng(board.cells, board.size, ground);
      // 説明（alt）は「ドット絵」。本人が添付の ALT から書き直せる
      const media = pngBytesMedia(bytes, w, h, t("ドット絵"));
      finished.current = true;
      if (timer.current) clearTimeout(timer.current);
      clearPixelDraft(owner);
      feedback.press();
      onDone(media);
    } catch (e) {
      feedback.error();
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const groundColor = PIXEL_GROUNDS.find((g) => g.id === ground)?.color ?? null;

  return (
    // Web 版：なぞっているあいだに、まわりの文字が選ばれないように
    <View className="flex-1 bg-page" style={[{ paddingTop: insets.top, paddingBottom: insets.bottom }, Platform.OS === "web" ? ({ userSelect: "none" } as object) : null]}>
      <View className="h-[52px] flex-row items-center gap-[8px] px-[12px]">
        <Pressable accessibilityRole="button" accessibilityLabel={t("ドット絵を閉じる")} hitSlop={8} onPress={close} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip">
          <Icon name="close" size={18} tone="fg" />
        </Pressable>
        <Txt round className="flex-1 text-[17px]" numberOfLines={1}>
          {t("ドット絵")}
        </Txt>
        <Button label={busy ? t("書き出しています…") : t("このドット絵を添付する")} icon="image-plus" variant="primary" size="sm" disabled={busy} onPress={done} />
      </View>

      <View className="flex-1 items-center justify-center px-[12px]">
        <View className="overflow-hidden rounded-[10px] border border-line" style={[{ width: disp, height: disp }, Platform.OS === "web" ? ({ cursor: "crosshair" } as object) : null]}>
          <Svg width={disp} height={disp} viewBox={`0 0 ${size} ${size}`}>
            <Ground size={size} color={groundColor} line={colors.sub} />
            <PixelLayer board={board} />
          </Svg>
          <View
            {...pan.panHandlers}
            style={[StyleSheet.absoluteFill, Platform.OS === "web" ? ({ touchAction: "none", userSelect: "none" } as object) : null]}
            accessibilityLabel={t("ドット絵の紙。指やマウスでなぞると塗れます")}
            testID={`pixel-paper-${size}`}
          />
        </View>
        {error ? (
          <Txt tone="hot" className="pt-[8px] text-[12.5px]" accessibilityLiveRegion="polite">
            {error}
          </Txt>
        ) : restored ? (
          <Txt tone="sub" className="pt-[8px] text-center text-[12.5px]" accessibilityLiveRegion="polite">
            {t("描きかけを戻しました")}
          </Txt>
        ) : null}
      </View>

      {/* 色 */}
      <View className="flex-row flex-wrap justify-center gap-[6px] px-[12px] pt-[10px]" accessibilityRole="radiogroup" accessibilityLabel={t("ドットの色")}>
        {PIXEL_COLORS.map((c, i) => {
          const on = tool !== "eraser" && color === i + 1;
          return (
            <Pressable
              key={c.color}
              accessibilityRole="radio"
              accessibilityLabel={t("ドットの色：{name}", { name: t(c.label) })}
              accessibilityState={{ checked: on }}
              aria-checked={on}
              hitSlop={3}
              onPress={() => {
                feedback.tap();
                setColor(i + 1);
                if (tool === "eraser") setTool("pen");
              }}
              className={`h-[32px] w-[32px] items-center justify-center rounded-[9px] ${on ? "border-2 border-accent" : "border border-line"}`}
            >
              <View className="h-[22px] w-[22px] rounded-[5px]" style={{ backgroundColor: c.color, borderWidth: c.color === "#ffffff" ? 1 : 0, borderColor: colors.line }} />
            </Pressable>
          );
        })}
      </View>

      {/* 道具・ひとつ戻す・全部消す */}
      <View className="flex-row items-center justify-center gap-[6px] px-[12px] pt-[10px]">
        <View className="flex-row gap-[6px]" accessibilityRole="radiogroup" accessibilityLabel={t("道具")}>
          {TOOLS.map((tl) => {
            const on = tool === tl.id;
            return (
              <Pressable
                key={tl.id}
                accessibilityRole="radio"
                accessibilityLabel={t("道具：{name}", { name: t(tl.label) })}
                accessibilityState={{ checked: on }}
                aria-checked={on}
                hitSlop={4}
                onPress={() => {
                  feedback.tap();
                  setTool(tl.id);
                }}
                className={`h-[36px] flex-row items-center gap-[4px] rounded-full px-[11px] ${on ? "bg-accent" : "bg-chip"}`}
              >
                <Icon name={tl.icon} size={15} tone={on ? "panel" : "fg"} />
                <Txt tone={on ? "panel" : "fg"} className="text-[12.5px] font-bold">
                  {t(tl.label)}
                </Txt>
              </Pressable>
            );
          })}
        </View>
        <View className="h-[24px] w-px bg-line" />
        <Pressable accessibilityRole="button" accessibilityLabel={t("ひとつ戻す")} hitSlop={4} disabled={!board.canUndo} onPress={undo} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip" style={{ opacity: board.canUndo ? 1 : 0.4 }}>
          <Icon name="corner-left" size={17} tone="fg" />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t("全部消す")} hitSlop={4} disabled={blank} onPress={clear} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip" style={{ opacity: blank ? 0.4 : 1 }}>
          <Icon name="trash" size={17} tone="hot" />
        </Pressable>
      </View>

      {/* マス目の数と、地（塗っていないところ）の色 */}
      <View className="min-h-[54px] flex-row flex-wrap items-center justify-center gap-x-[14px] gap-y-[6px] px-[12px] pb-[12px] pt-[10px]">
        <View className="flex-row items-center gap-[6px]" accessibilityRole="radiogroup" accessibilityLabel={t("マス目")}>
          <Txt tone="sub" className="text-[12px]">
            {t("マス目")}
          </Txt>
          {PIXEL_SIZES.map((n) => {
            const on = size === n;
            return (
              <Pressable
                key={n}
                accessibilityRole="radio"
                accessibilityLabel={t("マス目：{n}×{n}", { n })}
                accessibilityState={{ checked: on }}
                aria-checked={on}
                hitSlop={4}
                onPress={() => resize(n)}
                className={`h-[32px] items-center justify-center rounded-full px-[11px] ${on ? "bg-soft" : "bg-chip"}`}
              >
                <Txt tone={on ? "accent" : "fg"} className="text-[12.5px] font-bold">{`${n}×${n}`}</Txt>
              </Pressable>
            );
          })}
        </View>
        <View className="flex-row items-center gap-[6px]" accessibilityRole="radiogroup" accessibilityLabel={t("地の色")}>
          <Txt tone="sub" className="text-[12px]">
            {t("地")}
          </Txt>
          {PIXEL_GROUNDS.map((g) => {
            const on = ground === g.id;
            return (
              <Pressable
                key={g.id}
                accessibilityRole="radio"
                accessibilityLabel={t("地の色：{name}", { name: t(g.label) })}
                accessibilityState={{ checked: on }}
                aria-checked={on}
                hitSlop={4}
                onPress={() => {
                  feedback.tap();
                  setGround(g.id);
                  groundRef.current = g.id;
                  if (!blank) touch();
                }}
                className={`h-[32px] items-center justify-center rounded-full px-[11px] ${on ? "bg-soft" : "bg-chip"}`}
              >
                <Txt tone={on ? "accent" : "fg"} className="text-[12.5px] font-bold">
                  {t(g.label)}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}
