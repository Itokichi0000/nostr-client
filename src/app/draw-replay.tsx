// 描くところ（描く過程の再生）：お絵かきの投稿の絵（PNG）の中に入っている線のデータを、描いた順に再生する。
// 開くのは、投稿の「描くところ」の札から（components/note/NoteMain.tsx）。線のデータの形は components/draw/strokeData.ts
import { useLocalSearchParams } from "expo-router";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import Svg, { Path, Rect } from "react-native-svg";

import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { inkPath, PAPER, type Stroke } from "@/components/draw/ink";
import { loadStrokes, type Replay } from "@/components/draw/loadStrokes";
import { replayDuration, replayFrame } from "@/components/draw/strokeData";
import { strokesUrlOf } from "@/components/note/NoteMain";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { goBack } from "@/lib/nav";
import { useNote } from "@/nostr/eventCache";

/** 描き終えた 1 本の線（変わらないので、path は 1 回だけ作る） */
const DoneStroke = memo(function DoneStroke({ stroke, paper }: { stroke: Stroke; paper: string }) {
  const d = useMemo(() => inkPath(stroke.pts), [stroke.pts]);
  return <Path d={d} stroke={stroke.color ?? paper} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
});

/** いま描いている途中の線（点の数だけ） */
function PartialStroke({ stroke, points, paper }: { stroke: Stroke; points: number; paper: string }) {
  if (points <= 0) return null;
  return <Path d={inkPath(stroke.pts.slice(0, points * 2))} stroke={stroke.color ?? paper} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
}

/** 1 フレームに進める時間の上限（ほかのタブ・アプリから戻ったときに、一気に飛ばない） */
const MAX_STEP_MS = 100;

function Player({ replay, size }: { replay: Replay; size: number }) {
  const reduced = useReducedMotion();
  const total = useMemo(() => replayDuration(replay.strokes), [replay.strokes]);
  // 視差効果を減らす：動かさず、描き終えた絵を出す
  const [progress, setProgress] = useState(reduced ? 1 : 0);
  const [run, setRun] = useState(0);
  const elapsed = useRef(0);

  useEffect(() => {
    if (reduced) return;
    elapsed.current = 0;
    let last = Date.now();
    let frame: ReturnType<typeof requestAnimationFrame> | null = null;
    const tick = () => {
      const now = Date.now();
      elapsed.current += Math.min(MAX_STEP_MS, now - last);
      last = now;
      const p = Math.min(1, elapsed.current / total);
      setProgress(p);
      frame = p < 1 ? requestAnimationFrame(tick) : null;
    };
    frame = requestAnimationFrame(tick);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [total, run, reduced]);

  const shown = reduced ? 1 : progress;
  const { done, partial } = replayFrame(replay.strokes, shown);
  const finished = shown >= 1;
  return (
    <View className="items-center gap-[14px]">
      <View className="overflow-hidden rounded-[16px] border border-line" style={{ width: size, height: size }} testID="draw-replay-canvas" accessibilityLabel={t("描くところの再生")}>
        <Svg width={size} height={size} viewBox={`0 0 ${PAPER} ${PAPER}`}>
          <Rect x={0} y={0} width={PAPER} height={PAPER} fill={replay.paper} />
          {replay.strokes.slice(0, done).map((s, i) => (
            <DoneStroke key={i} stroke={s} paper={replay.paper} />
          ))}
          {done < replay.strokes.length ? <PartialStroke stroke={replay.strokes[done]} points={partial} paper={replay.paper} /> : null}
        </Svg>
      </View>
      {/* 進みの線 */}
      <View className="h-[4px] overflow-hidden rounded-full bg-chip" style={{ width: size }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(shown * 100) }}>
        <View className="h-[4px] rounded-full bg-accent" style={{ width: `${Math.round(shown * 100)}%` }} />
      </View>
      <Txt tone="sub" className="text-[12.5px]" testID="draw-replay-count">
        {t("{done} / {total} 本", { done: finished ? replay.strokes.length : done, total: replay.strokes.length })}
      </Txt>
      {reduced ? (
        <Txt tone="sub" className="px-[20px] text-center text-[12px]">
          {t("端末の「視差効果を減らす」がオンなので、描き終えた絵を出しています")}
        </Txt>
      ) : (
        <Button
          icon="play"
          label={t("もう一度")}
          disabled={!finished}
          onPress={() => {
            setProgress(0);
            setRun((n) => n + 1);
          }}
        />
      )}
    </View>
  );
}

export default function DrawReplayScreen() {
  const { id, url } = useLocalSearchParams<{ id: string; url: string }>();
  const { width, height } = useWindowDimensions();
  // 署名を確かめた投稿に、その絵の「描くところ」の印があるときだけ読む（リンクで、好きな URL を読ませない）
  const note = useNote(id);
  const allowed = !!note && typeof url === "string" && strokesUrlOf(note.tags, note.content) === url;
  const [state, setState] = useState<{ status: "loading" | "none" | "error" } | { status: "ready"; replay: Replay }>({ status: "loading" });

  useEffect(() => {
    if (!allowed || typeof url !== "string") return;
    let alive = true;
    loadStrokes(url)
      .then((replay) => alive && setState(replay ? { status: "ready", replay } : { status: "none" }))
      .catch(() => alive && setState({ status: "error" }));
    return () => {
      alive = false;
    };
  }, [allowed, url]);

  const size = Math.max(200, Math.floor(Math.min(width - 32, height - 320, 560)));
  return (
    <ScreenFrame>
      <Window title={t("描くところ")} onClose={goBack}>
        <View className="flex-1 items-center justify-center p-[16px]">
          {note === undefined || (allowed && state.status === "loading") ? (
            <Loading />
          ) : !allowed ? (
            <EmptyState title={t("この絵の描くところは見られません")} body={t("投稿が見つからないか、描いた順が入っていない絵です")} />
          ) : state.status === "ready" ? (
            <Player replay={state.replay} size={size} />
          ) : state.status === "none" ? (
            <EmptyState title={t("描いた順が入っていません")} body={t("置き場所で絵が作り直されたのかもしれません。絵そのものは投稿で見られます")} />
          ) : (
            <EmptyState title={t("絵を読み込めませんでした")} body={t("置き場所につながらないか、絵が大きすぎます")} />
          )}
        </View>
      </Window>
    </ScreenFrame>
  );
}
