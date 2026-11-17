// 遊び機能「消える投稿の煙」（vanishSmoke・初期オン・演出）：期限つきの投稿（NIP-40 expiration）が、見ているあいだに一覧から
// 消えるとき、その場所から煙を 1 回上げる（playFx の smoke）。消える前の「あと N 分で消える」の札は前からある（note/NoteExtras.tsx）。
// - 一覧（NoteList）は「いま」を分にそろえて比べるので、消えるのは期限のあとの分の境目。その少し前に 1 回だけ出す（scene2Math の vanishDelayMs）
// - 出すのは、一覧の中で・その画面が見えていて・行が画面の中にあるときだけ。同じ投稿は 1 回だけ（playFx の id）
// - 行ごとに置くのは大きさ 0 の View と、タイマー 1 つだけ（消える投稿の行だけ。1 分ごとの時計は使わない）
import { useIsFocused } from "expo-router";
import { useEffect, useRef } from "react";
import { Dimensions, View } from "react-native";

import { playFx } from "@/components/fx/fxBus";
import { useRevealTop } from "@/components/note/listScroll";
import { usePlay } from "@/lib/play/flags";
import { vanishDelayMs } from "@/lib/play/scene2Math";

export function VanishWatch({ id, expires }: { id: string; expires: number }) {
  const on = usePlay("vanishSmoke");
  const inList = useRevealTop() !== null;
  return on && inList ? <Watch id={id} expires={expires} /> : null;
}

function Watch({ id, expires }: { id: string; expires: number }) {
  const focused = useIsFocused();
  const ref = useRef<View>(null);
  useEffect(() => {
    if (!focused) return;
    const wait = vanishDelayMs(expires, Date.now());
    if (wait === null) return;
    const timer = setTimeout(() => {
      ref.current?.measureInWindow((x, y) => {
        const { width, height } = Dimensions.get("window");
        // 画面の外（上へ読み進めた・下にまだ来ていない）なら出さない
        if (!Number.isFinite(y) || y < 0 || y > height) return;
        playFx({ kind: "smoke", id: `vanish:${id}`, at: { x: Math.min(width - 40, Math.max(40, x + 60)), y }, strength: 2, sound: "puff" });
      });
    }, wait);
    return () => clearTimeout(timer);
  }, [focused, expires, id]);
  return <View ref={ref} collapsable={false} pointerEvents="none" testID="vanish-watch" style={{ width: 0, height: 0 }} />;
}
