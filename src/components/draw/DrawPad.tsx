// 落書きのキャンバス（全画面）。指・マウスで線を描く：色 8 つ・太さ 3 つ・消しゴム・ひとつ戻す／やり直す・全部消す・紙の色。
// 使う場面（target）：新しい投稿の落書き／落書きで返信（元の投稿の画像かカードを下に敷く）／手描きスタンプ（正方形・透明）／手書き DM／
// 手描きアイコン（正方形・紙の色つき）／署名（横長・透明）。
// 描き終えたら PNG にして呼んだ側に渡す（置き場所に上げる・送るのは呼んだ側の道筋）。線のデータは、絵に結びつけて覚える
// （doodleRegistry.ts。投稿のときに描き順のイベントにする）。描きかけは端末に残し、誤って閉じても次に開くと続きから描ける（doodleDraft.ts）。
// 描いているあいだは React に毎回描き直させない：いま描いている線の点は LiveInk に貯め、1 フレームに 1 回だけ、
// その線の部品（LiveStroke）だけを描き直す。描き終えた線は、線が増えたときだけ描き直す（InkLayers）
import { Image } from "expo-image";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Modal, PanResponder, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

import { useWindowInsets } from "@/hooks/useWindowInsets";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { Alert } from "@/lib/alert";
import type { DoodleBase, DoodleDoc } from "@/lib/doodleCodec";
import { encodeDoodleGif } from "@/lib/doodleGif";
import { feedback } from "@/lib/feedback";
import { useOverlayOpen } from "@/lib/overlay";
import type { PickedMedia } from "@/lib/upload";
import { ThemeScope, useTheme } from "@/theme/ThemeProvider";
import { clearDoodleDraft, loadDoodleDraft, saveDoodleDraft } from "./doodleDraft";
import { attachDoodle } from "./doodleRegistry";
import { exportDrawing, gifMedia } from "./exportDrawing";
import { BaseImageLayer, CardLayer, InkLayers } from "./InkLayers";
import { AVATAR_PX, edgePoint, EXPORT_PX, INKS, inkPath, MAX_POINTS, MAX_STROKES, PAPERS, sheetFor, SIGN_PX, SIGN_SHEET, SQUARE, STAMP_PX, STAMP_WIDTHS, WIDTHS, type PaperId, type Sheet, type Stroke } from "./ink";
import { loadBaseImage, releaseBaseImage, type LoadedImage } from "./loadBase";
import { layoutCard, type CardBase, type CardItem } from "./noteCard";
import { t } from "@/i18n";

/** ink.ts の inkPath と同じ丸め（小数 1 けた）。path の形を変えるときは inkPath と一緒に直す */
const r1 = (n: number) => Math.round(n * 10) / 10;

/** いま描いている線（点を貯め、1 フレームに 1 回だけ知らせる） */
class LiveInk {
  pts: number[] = [];
  color: string | null = null;
  width: number = WIDTHS[1].width;
  /** 描きはじめ（最初の線からのミリ秒）と、その時刻（かかった時間を計る） */
  private t = 0;
  private startedAt = 0;
  /** 線の時刻の時計：base（戻した描きかけの最後の線のあと）から、合わせた時刻（opened）からの時間を足す。合わせる前は null */
  private clock: { base: number; opened: number } | null = null;
  /** 時計を合わせる（もう合わせてあれば何もしない） */
  syncClock(base: number) {
    if (!this.clock) this.clock = { base, opened: Date.now() };
  }
  /** 時計を外す（全部消した・下の絵を選び直した。次に描ける状態になったら合わせ直す） */
  resetClock() {
    this.clock = null;
  }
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
    this.startedAt = Date.now();
    this.t = this.clock ? this.clock.base + (this.startedAt - this.clock.opened) : 0;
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
    const stroke: Stroke | null =
      this.pts.length > 0 ? { pts: this.pts, color: this.color, width: this.width, t: Math.round(this.t), d: Math.max(0, Date.now() - this.startedAt) } : null;
    this.pts = [];
    this.resetPath();
    this.notify();
    return stroke;
  }
}

/** いま描いている線だけを、1 フレームに 1 回描き直す。透明な紙の消しゴムは、離すまでは薄い灰色の線で出す（離したときに消える） */
function LiveStroke({ ink, paper }: { ink: LiveInk; paper: string | null }) {
  const v = useSyncExternalStore(ink.subscribe, ink.snapshot, ink.snapshot);
  const d = ink.path(v);
  if (!d) return null;
  const ghost = ink.color === null && paper === null;
  return <Path d={d} stroke={ghost ? "#9a94a8" : (ink.color ?? (paper as string))} strokeOpacity={ghost ? 0.55 : 1} strokeWidth={ink.width} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
}

/** 透明な紙のうしろの市松模様（スタンプ。書き出す SVG とは別なので、絵には入らない） */
function Checker({ width, height }: { width: number; height: number }) {
  const d = useMemo(() => {
    const cell = 16;
    let out = "";
    for (let y = 0; y * cell < height; y++) for (let x = y % 2; x * cell < width; x += 2) out += `M${x * cell} ${y * cell}h${cell}v${cell}h${-cell}z`;
    return out;
  }, [width, height]);
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
      <Rect x={0} y={0} width={width} height={height} fill="#ffffff" />
      <Path d={d} fill="#e7e3ee" />
    </Svg>
  );
}

/** 落書きで返信：下に敷けるもの（元の投稿のカードと、投稿の画像） */
export type ReplySource = { id: string; card: CardBase; images: { url: string; x?: string }[] };

/** どの場面の落書きか */
export type DrawTarget = { kind: "post" } | { kind: "reply"; source: ReplySource } | { kind: "stamp" } | { kind: "dm"; conv: string } | { kind: "avatar" } | { kind: "signature" };

type Props = {
  visible: boolean;
  onClose: () => void;
  /** 描いた絵（PNG）を渡す。添付に足す・送るのは呼ぶ側 */
  onDone: (media: PickedMedia) => void;
  target?: DrawTarget;
  /** 描きかけを残すアカウント */
  owner?: string | null;
};

const POST: DrawTarget = { kind: "post" };

export function DrawPad({ visible, onClose, onDone, target = POST, owner = null }: Props) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {visible ? (
        <ThemeScope>
          <Pad onClose={onClose} onDone={onDone} target={target} owner={owner} />
        </ThemeScope>
      ) : null}
    </Modal>
  );
}

/** 描きかけの置き場の名前 */
const slotOf = (target: DrawTarget) => (target.kind === "reply" ? `reply:${target.source.id}` : target.kind === "dm" ? `dm:${target.conv}` : target.kind);

/** 下に敷いたもの（画像は取り込んだ写し、カードは並べたもの） */
type Under = { base: DoodleBase; sheet: Sheet; image?: LoadedImage; card?: CardItem[] };

type Scene =
  | { stage: "pick" }
  | { stage: "loading"; base: Extract<DoodleBase, { t: "image" }> }
  | { stage: "draw"; under: Under | null };

const underCard = (card: CardBase): Under => {
  const { sheet, items } = layoutCard(card);
  return { base: card, sheet, card: items };
};

const sameSheet = (a: Sheet, doc: DoodleDoc | null) => !!doc && doc.w === a.w && doc.h === a.h;

function Pad({ onClose, onDone, target, owner }: Required<Omit<Props, "visible">>) {
  const { colors } = useTheme();
  const insets = useWindowInsets();
  const { width, height } = useWindowDimensions();
  // 開いているあいだ、Esc で下の画面まで戻らないように
  useOverlayOpen(true);
  const slot = slotOf(target);
  const stamp = target.kind === "stamp";
  // 署名：横長の透明な紙（スタンプと同じく、消しゴムは前の線を本当に消す）
  const sign = target.kind === "signature";
  const blank = sign ? SIGN_SHEET : SQUARE;
  const source = target.kind === "reply" ? target.source : null;
  // 端末に残した描きかけ（開いたときに 1 回だけ読む）
  const [saved] = useState(() => loadDoodleDraft(owner, slot));
  const [scene, setScene] = useState<Scene>(() => {
    if (!source) return { stage: "draw", under: null };
    // 描きかけがあれば、同じものを敷く。なければ、画像 1 枚ならその画像、画像がなければカード、何枚かあれば選ぶ
    const want: DoodleBase | null = saved?.base ?? (source.images.length === 1 ? { t: "image", ...source.images[0] } : source.images.length === 0 ? source.card : null);
    if (!want) return { stage: "pick" };
    if (want.t === "card") return { stage: "draw", under: underCard(want) };
    return { stage: "loading", base: want };
  });
  const [strokes, setStrokes] = useState<Stroke[]>(() => {
    if (!saved) return [];
    // 画像を敷く描きかけは、画像を取り込んで紙の大きさが決まってから戻す（下の effect）
    if (source) return saved.base?.t === "card" && sameSheet(underCard(saved.base).sheet, saved) ? saved.strokes : [];
    return sameSheet(blank, saved) ? saved.strokes : [];
  });
  const [redo, setRedo] = useState<Stroke[]>([]);
  const [restored, setRestored] = useState(() => strokes.length > 0);
  const [notice, setNotice] = useState<string | null>(null);
  const [paperId, setPaperId] = useState<PaperId>(() => PAPERS.find((p) => p.color === saved?.bg)?.id ?? "washi");
  const [ink, setInk] = useState<string>(INKS[0].color);
  const widths = stamp ? STAMP_WIDTHS : WIDTHS;
  const [penWidth, setPenWidth] = useState<number>(widths[1].width);
  const [eraser, setEraser] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const svgRef = useRef<Svg>(null);
  const [live] = useState(() => new LiveInk());

  const under = scene.stage === "draw" ? scene.under : null;
  const sheet = under?.sheet ?? blank;
  // 透明な紙（下に画像・カードを敷く、スタンプ、署名）：消しゴムは前の線を本当に消す
  const transparent = stamp || sign || !!source;
  const paper = transparent ? null : (PAPERS.find((p) => p.id === paperId)?.color ?? PAPERS[0].color);

  // 画像を取り込む。読めなければ（ほかのサイトの画像を読ませないサーバー・時間切れ）、投稿のカードに描く
  const loadingUrl = scene.stage === "loading" ? scene.base.url : null;
  useEffect(() => {
    if (scene.stage !== "loading") return;
    const base = scene.base;
    let alive = true;
    loadBaseImage(base.url)
      .then((image) => {
        if (!alive) return releaseBaseImage(image);
        const next: Under = { base, sheet: sheetFor(image.width, image.height), image };
        setScene({ stage: "draw", under: next });
        // 同じ画像・同じ紙の描きかけなら、続きから
        if (saved?.base?.t === "image" && saved.base.url === base.url && sameSheet(next.sheet, saved)) {
          setStrokes(saved.strokes);
          setRestored(true);
        }
      })
      .catch(() => {
        if (!alive) return;
        if (!source) return setScene({ stage: "draw", under: null });
        setNotice(t("この画像は読み込めなかったので、投稿のカードに描きます"));
        setScene({ stage: "draw", under: underCard(source.card) });
      });
    return () => {
      alive = false;
    };
    // 取り込む画像が変わったときだけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingUrl]);
  // 閉じるとき、取り込んだ写しを手放す
  const imageRef = useRef<LoadedImage | undefined>(undefined);
  useEffect(() => {
    const before = imageRef.current;
    imageRef.current = under?.image;
    if (before && before !== under?.image) releaseBaseImage(before);
  }, [under?.image]);
  useEffect(() => () => releaseBaseImage(imageRef.current), []);

  // 紙の大きさ（画面に出す px）。道具の段のぶんをあけて、画面に収める
  const scale = Math.min((width - 24) / sheet.w, (height - insets.top - insets.bottom - 250) / sheet.h, 620 / Math.max(sheet.w, sheet.h));
  const dispW = Math.max(120, Math.floor(sheet.w * scale));
  const dispH = Math.max(120, Math.floor(sheet.h * scale));

  // いまの絵（線のデータ）。描きかけの保存と、書き出した絵に結びつけるのに使う
  const doc = useMemo<DoodleDoc>(() => ({ v: 1, w: sheet.w, h: sheet.h, bg: paper, ...(under ? { base: under.base } : {}), strokes }), [sheet, paper, under, strokes]);
  const docRef = useRef(doc);
  const finished = useRef(false);
  const ready = scene.stage === "draw";
  // 描きかけを端末に残す（線を描き終えて 0.4 秒。描くたびには書かない）。閉じるときは、すぐ残す
  const dirty = useRef(false);
  useEffect(() => {
    docRef.current = doc;
    if (!ready || finished.current) return;
    // 開いたときのまま（戻した描きかけ・まだ何も描いていない）なら、書き直さない
    if (!dirty.current) return;
    const timer = setTimeout(() => {
      dirty.current = false;
      saveDoodleDraft(owner, slot, doc);
    }, 400);
    return () => clearTimeout(timer);
  }, [doc, ready, owner, slot]);
  useEffect(
    () => () => {
      if (dirty.current && !finished.current) saveDoodleDraft(owner, slot, docRef.current);
    },
    [owner, slot],
  );
  const touch = () => {
    dirty.current = true;
  };

  // 手の動きのときに読む、いまの道具（描くたびに PanResponder を作り直さない）
  const tool = useRef({ color: ink as string | null, width: penWidth, dispW, sheet });
  useEffect(() => {
    tool.current = { color: eraser ? null : ink, width: eraser ? Math.max(penWidth, 24) : penWidth, dispW, sheet };
  });
  const pan = useMemo(() => {
    // 紙の上の位置。紙の外に出た点は端に寄せない（寄せると、紙の外をなぞったぶんだけ端に沿って線が引かれていた）
    // 位置は「描きはじめた点の画面の位置 − 紙の中の位置」を紙の左上として、pageX・pageY から出す。
    // locationX は指の下の部品からの位置になることがあり（Web 版で紙の外の道具の上に出たとき）、紙の外ではあてにならない
    type Ev = { nativeEvent: { locationX?: number; locationY?: number; pageX?: number; pageY?: number } };
    const origin = { x: 0, y: 0 };
    const grab = (e: Ev) => {
      const { pageX, pageY, locationX, locationY } = e.nativeEvent;
      origin.x = (pageX ?? 0) - (locationX ?? 0);
      origin.y = (pageY ?? 0) - (locationY ?? 0);
    };
    const at = (e: Ev) => {
      const { dispW: w, sheet: sh } = tool.current;
      const k = sh.w / w;
      return [((e.nativeEvent.pageX ?? 0) - origin.x) * k, ((e.nativeEvent.pageY ?? 0) - origin.y) * k] as const;
    };
    const inside = (x: number, y: number) => {
      const sh = tool.current.sheet;
      return x >= 0 && y >= 0 && x <= sh.w && y <= sh.h;
    };
    const finish = () => {
      const s = live.end();
      if (!s) return;
      dirty.current = true;
      setStrokes((list) => [...list, s].slice(-MAX_STROKES));
      setRedo([]);
    };
    // 手の動きのときだけ tool を読む（描くときには読まない）
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      // 描いているあいだは、ほかの部品（シートを閉じる手の動きなど）に渡さない
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        grab(e);
        const [x, y] = at(e);
        if (!inside(x, y)) return;
        live.start(x, y, tool.current.color, tool.current.width);
      },
      onPanResponderMove: (e) => {
        const [x, y] = at(e);
        const drawing = live.pts.length > 0;
        if (inside(x, y)) {
          // 紙の外から戻ってきたら、新しい線にする
          if (drawing) live.add(x, y);
          else live.start(x, y, tool.current.color, tool.current.width);
          return;
        }
        if (!drawing) return;
        // 紙の外へ出た：紙の端まで引いて、線を終える
        const n = live.pts.length;
        const sh = tool.current.sheet;
        const [ex, ey] = edgePoint(live.pts[n - 2], live.pts[n - 1], x, y, sh.w, sh.h);
        live.add(ex, ey);
        finish();
      },
      onPanResponderRelease: finish,
      onPanResponderTerminate: finish,
    });
  }, [live]);
  // 時計は、描ける状態になったときに合わせる（戻した線の最後のあとから数える）
  useEffect(() => {
    if (!ready) return;
    const last = docRef.current.strokes.at(-1);
    live.syncClock(last ? (last.t ?? 0) + (last.d ?? 0) + 400 : 0);
  }, [ready, strokes.length, live]);

  const close = () => {
    if (busy) return;
    // 描きかけは残す（次に開くと続きから）。捨てるときは「全部消す」
    if (strokes.length > 0 && dirty.current) {
      dirty.current = false;
      saveDoodleDraft(owner, slot, doc);
    }
    onClose();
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
          setRedo([]);
          setRestored(false);
          live.resetClock();
          dirty.current = false;
          clearDoodleDraft(owner, slot);
        },
      },
    ]);
  };
  const undo = () => {
    const last = strokes.at(-1);
    if (!last) return;
    feedback.tap();
    touch();
    setStrokes((list) => list.slice(0, -1));
    setRedo((list) => [...list, last].slice(-MAX_STROKES));
  };
  const redoOne = () => {
    const next = redo.at(-1);
    if (!next) return;
    feedback.tap();
    touch();
    setRedo((list) => list.slice(0, -1));
    setStrokes((list) => [...list, next].slice(-MAX_STROKES));
  };
  /** 下に敷くものを選ぶ（落書きで返信） */
  const choose = (base: DoodleBase) => {
    feedback.tap();
    setNotice(null);
    setError(null);
    setStrokes([]);
    setRedo([]);
    setRestored(false);
    live.resetClock();
    dirty.current = false;
    clearDoodleDraft(owner, slot);
    setScene(base.t === "card" ? { stage: "draw", under: underCard(base) } : { stage: "loading", base });
  };
  const repick = () => {
    const go = () => {
      setStrokes([]);
      setRedo([]);
      setRestored(false);
      dirty.current = false;
      clearDoodleDraft(owner, slot);
      setScene({ stage: "pick" });
    };
    if (strokes.length === 0) return go();
    Alert.alert(t("下の絵を選び直しますか？"), t("いま描いた線は消えます"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("選び直す"), style: "destructive", onPress: go },
    ]);
  };
  const done = async () => {
    if (busy || !ready) return;
    if (strokes.length === 0) return setError(t("まだ何も描いていません"));
    setBusy(true);
    setError(null);
    try {
      let media = await exportDrawing(svgRef.current, { strokes, paper, sheet, long: stamp ? STAMP_PX : sign ? SIGN_PX : target.kind === "avatar" ? AVATAR_PX : EXPORT_PX, image: under?.image, card: under?.card });
      // 新しい投稿の落書きは、描いていく様子の動く GIF にする（ほかのクライアントでも描く過程が見える）。
      // 作れなかった・大きすぎたときは PNG のまま。下に画像・カードを敷いた返信は作れないので PNG（Noroshi の中では再生できる）
      if (target.kind === "post") {
        const gif = await encodeDoodleGif(doc, { pause: () => new Promise((r) => setTimeout(r, 0)) }).catch(() => null);
        if (gif) media = gifMedia(gif.bytes, { width: gif.width, height: gif.height });
      }
      // 線のデータを絵に結びつける（投稿のときに、描き順のイベントにする）。スタンプ・DM では使わない
      if (target.kind === "post" || target.kind === "reply") attachDoodle(media, doc);
      finished.current = true;
      clearDoodleDraft(owner, slot);
      feedback.press();
      onDone(media);
    } catch (e) {
      feedback.error();
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const title = target.kind === "reply" ? t("落書きで返信") : stamp ? t("スタンプを描く") : target.kind === "dm" ? t("手書きメモ") : target.kind === "avatar" ? t("アイコンを描く") : sign ? t("署名を描く") : t("落書き");
  const doneLabel = busy
    ? t("書き出しています…")
    : stamp
      ? t("スタンプにする")
      : target.kind === "dm"
        ? t("このメモを使う")
        : target.kind === "avatar"
          ? t("アイコンにする")
          : sign
            ? t("署名にする")
            : t("この絵を添付する");
  const canRepick = !!source && source.images.length > 0;

  return (
    // Web 版：なぞっているあいだに、まわりの文字が選ばれないように
    <View className="flex-1 bg-page" style={[{ paddingTop: insets.top, paddingBottom: insets.bottom }, Platform.OS === "web" ? ({ userSelect: "none" } as object) : null]}>
      <View className="h-[52px] flex-row items-center gap-[8px] px-[12px]">
        <Pressable accessibilityRole="button" accessibilityLabel={t("落書きを閉じる")} hitSlop={8} onPress={close} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip">
          <Icon name="close" size={18} tone="fg" />
        </Pressable>
        <Txt round className="flex-1 text-[17px]" numberOfLines={1}>
          {title}
        </Txt>
        {ready ? <Button label={doneLabel} icon={stamp ? "smile" : "image-plus"} variant="primary" size="sm" disabled={busy} hitSlop={6} style={strokes.length === 0 && !busy ? { opacity: 0.5 } : undefined} onPress={() => void done()} /> : null}
      </View>

      {scene.stage === "pick" && source ? (
        <View className="flex-1 items-center justify-center gap-[14px] px-[16px]">
          <Txt round className="text-[16px]">
            {t("どの絵に描きますか？")}
          </Txt>
          <View className="flex-row flex-wrap justify-center gap-[10px]" accessibilityRole="radiogroup" accessibilityLabel={t("下に敷く絵")}>
            {source.images.slice(0, 8).map((img, i) => (
              <Pressable
                key={img.url + i}
                accessibilityRole="button"
                accessibilityLabel={t("画像 {i} に描く", { i: i + 1 })}
                onPress={() => choose({ t: "image", ...img })}
                className="overflow-hidden rounded-[14px] border border-line bg-chip"
                style={{ width: 132, height: 132 }}
              >
                <Image source={img.url} style={{ width: 132, height: 132 }} contentFit="cover" transition={0} />
              </Pressable>
            ))}
          </View>
          <Button label={t("投稿のカードに描く")} icon="article" onPress={() => choose(source.card)} />
        </View>
      ) : scene.stage === "loading" ? (
        <View className="flex-1 items-center justify-center gap-[10px]">
          <ActivityIndicator color={colors.accent} />
          <Txt tone="sub" className="text-[13px]">
            {t("画像を読み込んでいます…")}
          </Txt>
        </View>
      ) : (
        <>
          {/* 紙は道具のすぐ上に寄せる（縦長の画面で、紙と道具のあいだが大きく空かないように） */}
          <View className="flex-1 items-center justify-end px-[12px] pb-[10px]">
            <View
              className="overflow-hidden rounded-[16px] border border-line"
              style={[{ width: dispW, height: dispH, boxShadow: "0 4px 18px rgba(60,30,90,0.10)" }, Platform.OS === "web" ? ({ cursor: "crosshair" } as object) : null]}
            >
              {stamp || sign ? <Checker width={dispW} height={dispH} /> : null}
              {/* View で包む：Web 版では、位置を決めた市松模様（absolute）が、包んでいない svg の上に描かれて線が隠れる */}
              <View style={{ width: dispW, height: dispH }}>
                <Svg ref={svgRef} width={dispW} height={dispH} viewBox={`0 0 ${sheet.w} ${sheet.h}`}>
                  {paper ? <Rect x={0} y={0} width={sheet.w} height={sheet.h} fill={paper} /> : null}
                  {under?.image ? <BaseImageLayer uri={under.image.uri} sheet={sheet} /> : null}
                  {under?.card ? <CardLayer items={under.card} /> : null}
                  <InkLayers strokes={strokes} paper={paper} sheet={sheet} />
                  <LiveStroke ink={live} paper={paper} />
                </Svg>
              </View>
              <View
                {...pan.panHandlers}
                style={[StyleSheet.absoluteFill, Platform.OS === "web" ? ({ touchAction: "none", userSelect: "none" } as object) : null]}
                accessibilityLabel={t("落書きの紙。指やマウスでなぞると線が引けます")}
              />
            </View>
            {error ? (
              <Txt tone="hot" className="pt-[8px] text-[12.5px]" accessibilityLiveRegion="polite">
                {error}
              </Txt>
            ) : notice ? (
              <Txt tone="sub" className="pt-[8px] text-center text-[12.5px]" accessibilityLiveRegion="polite">
                {notice}
              </Txt>
            ) : restored ? (
              <Txt tone="sub" className="pt-[8px] text-center text-[12.5px]" accessibilityLiveRegion="polite">
                {t("描きかけを戻しました")}
              </Txt>
            ) : null}
          </View>

          {/* 道具は 1 枚のパネルにまとめる */}
          <View className="mx-[10px] mb-[6px] rounded-[22px] border border-line bg-panel pt-[2px]">
            {/* 筆の色。消しゴムのあいだは淡くする（押せば、消しゴムを外してその色で描く） */}
            <View className="flex-row flex-wrap justify-center gap-[8px] px-[12px] pt-[10px]" style={eraser ? { opacity: 0.4 } : undefined} accessibilityRole="radiogroup" accessibilityLabel={t("筆の色")}>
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

            {/* 太さ・消しゴム・ひとつ戻す・やり直す・全部消す */}
            <View className="flex-row items-center justify-center gap-[6px] px-[12px] pt-[10px]">
              {widths.map((w, i) => {
                const on = penWidth === w.width;
                const dot = 6 + i * 5;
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
                    className={`h-[36px] w-[38px] items-center justify-center rounded-full ${on ? "bg-soft" : "bg-chip"}`}
                  >
                    <View className={`rounded-full ${on ? "bg-accent" : "bg-sub"}`} style={{ width: dot, height: dot }} />
                  </Pressable>
                );
              })}
              <View className="h-[24px] w-px bg-line" />
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel={t("消しゴム")}
                accessibilityState={{ checked: eraser }}
                hitSlop={4}
                onPress={() => {
                  feedback.tap();
                  setEraser((v) => !v);
                }}
                // 選んだ印は、となりの太さと同じ淡い地
                className={`h-[36px] flex-row items-center gap-[4px] rounded-full px-[10px] ${eraser ? "bg-soft" : "bg-chip"}`}
              >
                <Txt tone={eraser ? "accent" : "fg"} className="text-[12.5px] font-bold">
                  {t("消しゴム")}
                </Txt>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t("ひとつ戻す")} hitSlop={4} disabled={strokes.length === 0} onPress={undo} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip" style={{ opacity: strokes.length === 0 ? 0.4 : 1 }}>
                <Icon name="corner-left" size={17} tone="fg" />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t("やり直す")} hitSlop={4} disabled={redo.length === 0} onPress={redoOne} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip" style={{ opacity: redo.length === 0 ? 0.4 : 1 }}>
                {/* 「ひとつ戻す」の矢印を左右に返したもの */}
                <View style={{ transform: [{ scaleX: -1 }] }}>
                  <Icon name="corner-left" size={17} tone="fg" />
                </View>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t("全部消す")} hitSlop={4} disabled={strokes.length === 0} onPress={clear} className="h-[36px] w-[36px] items-center justify-center rounded-full bg-chip" style={{ opacity: strokes.length === 0 ? 0.4 : 1 }}>
                <Icon name="trash" size={17} tone="hot" />
              </Pressable>
            </View>

            {/* 紙の色（新しい落書き・手書きメモ）／下の絵を選び直す（返信）／スタンプのひとこと */}
            <View className="min-h-[54px] flex-row items-center justify-center gap-[8px] px-[12px] pb-[12px] pt-[10px]" accessibilityRole={paper ? "radiogroup" : undefined} accessibilityLabel={paper ? t("紙の色") : undefined}>
              {paper ? (
                <>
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
                          touch();
                          setPaperId(p.id);
                        }}
                        className={`h-[32px] w-[32px] items-center justify-center rounded-full ${on ? "border-2 border-accent" : "border border-line"}`}
                      >
                        <View className="h-[22px] w-[22px] rounded-full" style={{ backgroundColor: p.color, borderWidth: 1, borderColor: colors.line }} />
                      </Pressable>
                    );
                  })}
                </>
              ) : stamp || sign ? (
                <Txt tone="sub" className="text-center text-[12px] leading-[17px]">
                  {sign ? t("背景は透明になります。投稿の最後に、小さな絵として付きます") : t("背景は透明になります。太い線で大きく描くと、小さくしても見やすいです")}
                </Txt>
              ) : canRepick ? (
                <Button size="sm" icon="image" label={t("下の絵を選び直す")} onPress={repick} />
              ) : (
                <Txt tone="sub" className="text-center text-[12px] leading-[17px]">
                  {t("元の投稿のカードの上に描けます")}
                </Txt>
              )}
            </View>
          </View>
        </>
      )}
    </View>
  );
}
