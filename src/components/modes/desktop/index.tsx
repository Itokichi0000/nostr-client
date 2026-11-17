// デスクトップモード（modeDesktop）：人ごとのウィンドウに、その人の最新の投稿（3 件まで）。新しく投稿した人から 8 人。
// パソコンの幅では重ねて並べ、タイトルバーをドラッグで動かせる（押したウィンドウがいちばん前に）。スマホでは 1 枚ずつ、‹ › で切り替える。
// 色は着せ替えのトークン。投稿を押すとスレッド
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, useWindowDimensions, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/Placeholders";
import { BodyText, Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { registerViewMode, type ViewModeProps } from "../registry";
import { modeText, openThread, useModeNotes, useName } from "../modeFeed";
import { useLiveFeed } from "../modes2Feed";
import { cascadeAt, clampWindow, hhmm, windowsByAuthor } from "../modes2Math";

const MAX_WINDOWS = 8;
const PER_WINDOW = 3;
const WIN_W = 300;
const WIN_H = 280;

type Win = { pubkey: string; items: NDKEvent[] };

function Post({ event }: { event: NDKEvent }) {
  return (
    <Pressable
      testID="mode-desktop-post"
      accessibilityRole="link"
      accessibilityLabel={t("{time} の投稿。押すと投稿へ", { time: hhmm(event.created_at ?? 0) })}
      onPress={() => openThread(event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="gap-[2px] border-b border-line py-[6px]"
    >
      <Txt tone="sub" className="text-[10px]">
        {hhmm(event.created_at ?? 0)}
      </Txt>
      <BodyText size="sm" numberOfLines={4}>
        {modeText(event)}
      </BodyText>
    </Pressable>
  );
}

/** ウィンドウの中身（タイトルバー＋投稿）。titleProps：ドラッグを受け取る（パソコンだけ） */
function Frame({ win, height, titleProps, extra }: { win: Win; height?: number; titleProps?: object; extra?: ReactNode }) {
  const name = useName(win.pubkey);
  return (
    <View testID="mode-desktop-window" accessibilityLabel={t("{name} のウィンドウ", { name })} className="overflow-hidden rounded-[8px] border-2 border-fg bg-panel" style={{ height }}>
      <View {...titleProps} className="h-[30px] flex-row items-center gap-[6px] bg-accent px-[8px]" style={(titleProps ? { cursor: "grab", userSelect: "none" } : undefined) as object}>
        <Avatar pubkey={win.pubkey} size={18} />
        <Txt round tone="panel" numberOfLines={1} className="flex-1 text-[12px]">
          {`${name}.txt`}
        </Txt>
        {extra}
      </View>
      <View className="flex-1 px-[10px]">
        {win.items.map((e) => (
          <Post key={e.id} event={e} />
        ))}
      </View>
    </View>
  );
}

const Floating = memo(function Floating({
  win,
  x,
  y,
  z,
  onMove,
  onFocus,
  areaW,
  areaH,
}: {
  win: Win;
  x: number;
  y: number;
  z: number;
  onMove: (pk: string, x: number, y: number) => void;
  onFocus: (pk: string) => void;
  areaW: number;
  areaH: number;
}) {
  const live = useRef({ x, y, onMove, onFocus, areaW, areaH });
  useEffect(() => {
    live.current = { x, y, onMove, onFocus, areaW, areaH };
  });
  const start = useRef({ px: 0, py: 0, x: 0, y: 0 });
  // ドラッグはタイトルバーの押す知らせ（responder）で受ける（列の幅のつまみ WideFrame の ResizeHandle と同じ形）。
  // 手の動きのときだけ live を読む（描くときには読まない）
  const titleProps = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    // 外の一覧（引っぱって更新など）に、ドラッグの途中で取られないように
    onResponderTerminationRequest: () => false,
    onResponderGrant: (e: GestureResponderEvent) => {
      start.current.px = e.nativeEvent.pageX;
      start.current.py = e.nativeEvent.pageY;
      start.current.x = live.current.x;
      start.current.y = live.current.y;
      live.current.onFocus(win.pubkey);
    },
    onResponderMove: (e: GestureResponderEvent) => {
      const c = live.current;
      const p = clampWindow(start.current.x + e.nativeEvent.pageX - start.current.px, start.current.y + e.nativeEvent.pageY - start.current.py, c.areaW, c.areaH, WIN_W);
      c.onMove(win.pubkey, p.x, p.y);
    },
  };
  return (
    <View style={{ position: "absolute", left: x, top: y, width: WIN_W, zIndex: z }} onTouchStart={() => onFocus(win.pubkey)}>
      <Frame win={win} height={WIN_H} titleProps={titleProps} />
    </View>
  );
});

function DesktopMode({ feed }: ViewModeProps) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const { shown } = useModeNotes(feed, { step: 60 });
  // 新着をそのまま入れる（タイムラインが止めていった feed を、見えているあいだ動かす）
  useLiveFeed(feed);
  const wins = useMemo(() => windowsByAuthor(shown, MAX_WINDOWS, PER_WINDOW), [shown]);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const [order, setOrder] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    if (w !== area.w || h !== area.h) setArea({ w, h });
  };
  const onMove = useMemo(() => (pk: string, x: number, y: number) => setMoved((m) => ({ ...m, [pk]: { x, y } })), []);
  const onFocus = useMemo(() => (pk: string) => setOrder((o) => (o[o.length - 1] === pk ? o : [...o.filter((p) => p !== pk), pk])), []);
  if (wins.length === 0)
    return feed.eose ? (
      <EmptyState title={t("ウィンドウがありません")} body={t("フォローの人が投稿すると、人ごとのウィンドウが開きます")} />
    ) : (
      <View className="p-[16px]">
        <Loading />
      </View>
    );
  if (!wide) {
    const i = Math.min(page, wins.length - 1);
    const win = wins[i];
    const go = (d: number) => {
      feedback.tap();
      setPage((i + d + wins.length) % wins.length);
    };
    return (
      <View testID="mode-desktop" className="flex-1 gap-[8px] px-[12px] pt-[8px]" style={{ paddingBottom: 100 }}>
        <View className="flex-row items-center justify-between">
          <Pressable accessibilityRole="button" accessibilityLabel={t("前のウィンドウ")} onPress={() => go(-1)} hitSlop={10} className="h-[32px] w-[40px] items-center justify-center rounded-full bg-chip">
            <Icon name="chevron-left" size={18} tone="sub" />
          </Pressable>
          <Txt tone="sub" className="text-[12px]">{`${i + 1} / ${wins.length}`}</Txt>
          <Pressable accessibilityRole="button" accessibilityLabel={t("次のウィンドウ")} onPress={() => go(1)} hitSlop={10} className="h-[32px] w-[40px] items-center justify-center rounded-full bg-chip">
            <Icon name="chevron-right" size={18} tone="sub" />
          </Pressable>
        </View>
        <View className="flex-1">
          <Frame key={win.pubkey} win={win} />
        </View>
      </View>
    );
  }
  return (
    <View testID="mode-desktop" style={{ flex: 1 }} onLayout={onLayout}>
      {area.w > 0
        ? wins.map((win, i) => {
            const at = moved[win.pubkey] ?? cascadeAt(i, area.w, area.h - 90, WIN_W, WIN_H, 44);
            const z = order.indexOf(win.pubkey) + 1 + wins.length;
            return <Floating key={win.pubkey} win={win} x={at.x} y={at.y} z={order.includes(win.pubkey) ? z : i + 1} onMove={onMove} onFocus={onFocus} areaW={area.w} areaH={area.h} />;
          })
        : null}
    </View>
  );
}

registerViewMode({ id: "desktop", label: "デスクトップモード", icon: "layers", play: "modeDesktop", Component: DesktopMode }); // i18n-ignore
