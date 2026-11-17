// スクラッチ投稿の表示：本文を銀色の面でおおい、指（マウス）でこすると見えてくる。半分ほどこすると全部めくれる。
// 押すだけでめくれる「めくる」のボタンも出す（読み上げ・キーボード・こすりにくい人のため）。
// めくったことは投稿の id ごとに覚える（lib/play/postPlayMemory.ts。アプリを開いているあいだだけ）。
//
// 一覧の行の中に置くので、ずっと動くものはない（面はふつうの View のマス目。動くのは、こすっているあいだと、めくれる 1 回だけ）。
// 一覧のスクロールとぶつからないように、指を横に動かしはじめたときだけ「こすった」と数える（縦に動かしはじめたら、一覧に渡す）。
// 面は行の Pressable の中にあるので、触りはじめで引き取る（あとからは引き取れない）。面を押しても、投稿は開かない
import { cloneElement, isValidElement, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { PanResponder, Platform, Pressable, StyleSheet, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { Vanish } from "@/components/Vanish";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { isScratch, withoutScratchWarning } from "@/lib/play/postPlay";
import { isScratched, rememberScratched } from "@/lib/play/postPlayMemory";
import { clearedRatio, gridFor, REVEAL_AT, rubCells, rubIntent, type Point } from "@/lib/play/scratchGrid";
import { registerNotePlay, type NotePlayProps } from "./registry";

// 銀の面の色（スクラッチカードの絵の色。着せ替えで変えない）
const SILVER = ["#c5c9d1", "#b4b9c3"] as const;
const SILVER_INK = "#3f4450";
/** おおっているあいだの高さの下限（1 行だけの投稿でも、こすれる広さにする） */
const MIN_HEIGHT = 76;
const web = Platform.OS === "web";

type Body = { tags: string[][] };

/**
 * 本文（NoteContent）に渡す投稿から、スクラッチのための閲覧注意だけを外す（銀の面が、閲覧注意の代わり）。
 * もとの投稿は書き換えず、tags だけを差し替えた写しを作る（ほかの項目・関数は、もとの投稿のものを使う）
 */
function useUncovered(children: ReactNode): ReactNode {
  const source = isValidElement(children) ? (children.props as { event?: Body }).event : undefined;
  const view = useMemo(() => {
    if (!source || !Array.isArray(source.tags)) return null;
    const tags = withoutScratchWarning(source.tags);
    if (tags.length === source.tags.length) return null;
    return Object.create(source, { tags: { value: tags, enumerable: true } }) as Body;
  }, [source]);
  return view && isValidElement(children) ? cloneElement(children as ReactElement<{ event: Body }>, { event: view }) : children;
}

/** 銀の面。こすったマスが透けて、REVEAL_AT をこえたら onDone */
function Cover({ onDone }: { onDone: () => void }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const grid = useMemo(() => (size ? gridFor(size.w, size.h) : null), [size]);
  const [cleared, setCleared] = useState<boolean[]>([]);
  const [gone, setGone] = useState(false);
  const root = useRef<View>(null);
  // こすっているあいだの様子（描き直しをまたいで持つ。responder は 1 回だけ作る）
  const live = useRef({ grid, cleared, origin: { x: 0, y: 0 }, last: null as Point | null, rubbing: null as boolean | null, done: false });
  // 面の大きさが変わったら（画像が読めて高さが変わったなど）、はがしたところは、はじめから
  const [shownGrid, setShownGrid] = useState(grid);
  if (shownGrid !== grid) {
    setShownGrid(grid);
    setCleared([]);
  }
  useEffect(() => {
    live.current.grid = grid;
    live.current.cleared = [];
  }, [grid]);

  const responder = useMemo(
    () =>
      // 手の動きのときだけ live を読む（描くときには読まない。components/SwipeRow.tsx と同じ形）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        // 行（Pressable）の中にあるので、触りはじめで引き取る。一覧のスクロールは止めない（Android）
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onShouldBlockNativeResponder: () => false,
        // こすっているあいだは渡さない。縦に動かしはじめた（スクロールしたい）ときは渡す
        onPanResponderTerminationRequest: () => live.current.rubbing !== true,
        onPanResponderGrant: (e) => {
          const n = e.nativeEvent;
          // 面の左上の位置（画面の中）。動いているあいだの位置は、ここからの差で出す
          live.current.origin = { x: n.pageX - n.locationX, y: n.pageY - n.locationY };
          live.current.last = { x: n.locationX, y: n.locationY };
          live.current.rubbing = null;
        },
        onPanResponderMove: (e, g) => {
          const s = live.current;
          if (s.done || !s.grid) return;
          if (s.rubbing === null) s.rubbing = rubIntent(g.dx, g.dy);
          if (!s.rubbing) return;
          const p = { x: e.nativeEvent.pageX - s.origin.x, y: e.nativeEvent.pageY - s.origin.y };
          const fresh = rubCells(s.grid, s.cleared, s.last ?? p, p);
          s.last = p;
          if (fresh === 0) return;
          if (clearedRatio(s.grid, s.cleared) >= REVEAL_AT) {
            s.done = true;
            feedback.snap();
            setGone(true);
          }
          setCleared([...s.cleared]);
        },
        onPanResponderRelease: () => {
          live.current.rubbing = null;
          live.current.last = null;
        },
        onPanResponderTerminate: () => {
          live.current.rubbing = null;
          live.current.last = null;
        },
      }),
    [],
  );

  // Web 版は、マウスでこすって離したときのクリックが行（投稿を開く）に届くので、面の上のクリックは行に渡さない
  useEffect(() => {
    if (!web) return;
    const el = root.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    const swallow = (e: Event) => e.stopPropagation();
    el.addEventListener("click", swallow);
    return () => el.removeEventListener("click", swallow);
  }, []);

  const started = cleared.some(Boolean);
  return (
    <Vanish gone={gone} onGone={onDone} style={StyleSheet.absoluteFill}>
      <View
        ref={root}
        testID="scratch-cover"
        pointerEvents="box-only"
        accessible={false}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setSize((cur) => (cur && Math.abs(cur.w - width) < 1 && Math.abs(cur.h - height) < 1 ? cur : { w: width, h: height }));
        }}
        style={[StyleSheet.absoluteFill, styles.cover, web ? (WEB_COVER as object) : null]}
        {...responder.panHandlers}
      >
        {grid ? (
          Array.from({ length: grid.rows }, (_r, r) => (
            <View key={r} style={styles.row}>
              {Array.from({ length: grid.cols }, (_c, c) => (
                <View key={c} style={[styles.cell, cleared[r * grid.cols + c] ? null : { backgroundColor: SILVER[(r + c) % 2] }]} />
              ))}
            </View>
          ))
        ) : (
          // 大きさがわかるまでは、1 枚でおおう（中身が一瞬見えないように）
          <View style={[styles.cell, { backgroundColor: SILVER[0] }]} />
        )}
        {started ? null : (
          <View style={[StyleSheet.absoluteFill, styles.hint]}>
            <Txt className="text-[12.5px] font-bold" style={{ color: SILVER_INK }} maxFontSizeMultiplier={1.2} numberOfLines={1}>
              {t("こすってめくる")}
            </Txt>
          </View>
        )}
      </View>
    </Vanish>
  );
}

// 縦の動きはブラウザのスクロールに渡し、横の動きだけを受け取る。こすっても文字を選ばない
const WEB_COVER = { touchAction: "pan-y", userSelect: "none", cursor: "grab" };

function ScratchWrap({ event, children }: NotePlayProps & { children: ReactNode }) {
  const [open, setOpen] = useState(() => isScratched(event.id));
  const body = useUncovered(children);
  const reveal = () => {
    rememberScratched(event.id);
    setOpen(true);
  };
  return (
    <View style={styles.wrap}>
      <View style={open ? null : styles.covered}>
        {/* おおっているあいだは、中身を押せない・読み上げない */}
        <View pointerEvents={open ? "auto" : "none"} aria-hidden={!open} accessibilityElementsHidden={!open} importantForAccessibility={open ? "auto" : "no-hide-descendants"}>
          {body}
        </View>
        {open ? null : <Cover onDone={reveal} />}
      </View>
      {open ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("スクラッチをめくる")}
          hitSlop={6}
          onPress={() => {
            feedback.pop();
            reveal();
          }}
          className="min-h-[28px] flex-row items-center gap-[4px] self-start rounded-full bg-chip px-[10px]"
        >
          <Icon name="layers" size={12} tone="sub" />
          <Txt tone="sub" className="text-[11.5px] font-bold">
            {t("めくる")}
          </Txt>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  covered: { minHeight: MIN_HEIGHT, overflow: "hidden", borderRadius: 12 },
  cover: { borderRadius: 12, overflow: "hidden" },
  row: { flex: 1, flexDirection: "row" },
  cell: { flex: 1 },
  hint: { alignItems: "center", justifyContent: "center" },
});

registerNotePlay({ id: "scratch", flag: "scratch", match: (event) => isScratch(event.tags), Wrap: ScratchWrap });
