// 落書きを、描いた順に再生する（タイムラインの画像の上に重ねる）。実際にかかった時間のままではなく、数秒に縮める
// （lib/doodleCodec.ts の replayPlan）。押すと終わる。描き順のデータが取れない・読めないときは、何もせずに終わる（ふつうの画像のまま）。
// 下に敷いたもの（落書きリプライの元の画像・カード）の上で、線だけを再生する。敷いたものを出せないときは、
// できあがった絵を薄くして、その上で再生する。
// 動かすのは再生しているあいだだけ：1 フレームに 1 回、いま描いている線の部品だけを描き直す（描き終えた線は InkStroke が覚えている）
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import Svg, { Rect } from "react-native-svg";

import { toast } from "@/components/overlay/Toast";
import { pointsShown, replayPlan, type DoodleDoc, type Stroke } from "@/lib/doodleCodec";
import { isMediaUrl } from "@/lib/mediaUrl";
import { loadStrokes } from "@/nostr/doodle";
import type { DoodleRef } from "@/nostr/doodleSpec";
import { BaseImageLayer, CardLayer, InkLayers } from "./InkLayers";
import { layoutCard } from "./noteCard";
import { t } from "@/i18n";

/** 描き終わったあと、できあがった絵に戻るまでの間（ミリ秒） */
const HOLD_MS = 450;

/** 再生の進み（何本目の線の、何点目まで） */
type Frame = { k: number; n: number };

function frameAt(doc: DoodleDoc, plan: ReturnType<typeof replayPlan>, ms: number): Frame {
  const { spans } = plan;
  for (let i = 0; i < spans.length; i++) {
    if (ms < spans[i].end) return { k: i, n: pointsShown(doc.strokes[i], spans[i], ms) };
  }
  return { k: spans.length, n: 0 };
}

function Player({ doc, onEnd }: { doc: DoodleDoc; onEnd: () => void }) {
  const plan = useMemo(() => replayPlan(doc.strokes), [doc]);
  const [frame, setFrame] = useState<Frame>({ k: 0, n: 0 });
  useEffect(() => {
    let raf: ReturnType<typeof requestAnimationFrame> | null = null;
    let hold: ReturnType<typeof setTimeout> | null = null;
    const started = Date.now();
    const tick = () => {
      const ms = Date.now() - started;
      const next = frameAt(doc, plan, ms);
      setFrame((f) => (f.k === next.k && f.n === next.n ? f : next));
      if (ms >= plan.total) {
        hold = setTimeout(onEnd, HOLD_MS);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      if (raf !== null) cancelAnimationFrame(raf);
      if (hold !== null) clearTimeout(hold);
    };
  }, [doc, plan, onEnd]);

  const sheet = useMemo(() => ({ w: doc.w, h: doc.h }), [doc]);
  // 描き終えた線（線が 1 本終わるたびに配列を作り直す）と、いま描いている線の途中まで
  const done = useMemo(() => doc.strokes.slice(0, frame.k), [doc, frame.k]);
  const shown = useMemo<Stroke[]>(() => {
    const cur = doc.strokes[frame.k];
    if (!cur || frame.n <= 0) return done;
    return [...done, { ...cur, pts: cur.pts.slice(0, frame.n * 2) }];
  }, [doc, done, frame]);
  const base = doc.base;
  const card = useMemo(() => (base?.t === "card" ? layoutCard(base).items : null), [base]);
  const image = base?.t === "image" && isMediaUrl(base.url) ? base.url : null;
  // 下に敷くものがない（透明な紙で、元の画像を出せない）ときは、できあがった絵を薄くして、その上で再生する
  const veil = !doc.bg && !card && !image;
  return (
    <Svg width="100%" height="100%" viewBox={`0 0 ${doc.w} ${doc.h}`} preserveAspectRatio="xMidYMid slice">
      {doc.bg ? <Rect x={0} y={0} width={doc.w} height={doc.h} fill={doc.bg} /> : null}
      {veil ? <Rect x={0} y={0} width={doc.w} height={doc.h} fill="#ffffff" fillOpacity={0.82} /> : null}
      {image ? <BaseImageLayer uri={image} sheet={sheet} /> : null}
      {card ? <CardLayer items={card} /> : null}
      <InkLayers strokes={shown} paper={doc.bg} sheet={sheet} />
    </Svg>
  );
}

/**
 * 画像の上に重ねて再生する。doodle：投稿が指している描き順、author：投稿を書いた人。
 * onEnd：再生が終わった・押して終わらせた・データが取れなかった
 */
export function DoodleReplay({ doodle, author, onEnd }: { doodle: DoodleRef; author: string; onEnd: () => void }) {
  const [doc, setDoc] = useState<DoodleDoc | null>(null);
  useEffect(() => {
    let alive = true;
    loadStrokes(doodle, author).then((d) => {
      if (!alive) return;
      if (d) return setDoc(d);
      // 取れないときは、ふつうの画像のまま
      toast(t("描くところのデータが見つかりませんでした"), "error");
      onEnd();
    });
    return () => {
      alive = false;
    };
  }, [doodle, author, onEnd]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={doc ? t("描くところを再生しています。押すと終わります") : t("描くところを読み込んでいます。押すとやめます")}
      onPress={onEnd}
      style={[StyleSheet.absoluteFill, doc ? null : { backgroundColor: "rgba(0,0,0,0.25)", alignItems: "center", justifyContent: "center" }]}
    >
      {doc ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Player doc={doc} onEnd={onEnd} />
        </View>
      ) : (
        <ActivityIndicator color="#ffffff" />
      )}
    </Pressable>
  );
}
