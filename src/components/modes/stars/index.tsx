// 星空モード（modeStars）：このフィードで投稿した人（フォローの人）を星に。反応（いいね・リポスト・返信）の多い人ほど明るく大きく、
// 場所は公開鍵から決まる（いつも同じ場所）。開いたあとに新しく投稿した人の星は 1 回だけ瞬く（Kick）。押すとその人の最新の投稿。
// 夜空の地は絵の色（着せ替えの色にしない）。背景の小さな星のまたたきは Web だけ CSS（cssLoop.web.ts）で、見えていないあいだは止める
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo, useMemo, useState } from "react";
import { Pressable, View, type LayoutChangeEvent } from "react-native";

import { Kick } from "@/components/Flair";
import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { twinkleStyle } from "@/lib/cssLoop";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { registerViewMode, type ViewModeProps } from "../registry";
import { isPlainNote, openThread, useModeFilter, useModeStats, useName } from "../modeFeed";
import { useLiveFeed, useScreenLive } from "../modes2Feed";
import { starGlow, starPositions, unitOf } from "../modes2Math";

/** 星にする人の数（新しく投稿した人から） */
const MAX_STARS = 40;
/** 名前を出す星の数（明るい順） */
const LABELED = 8;
const SKY = "#0b1026";
const STAR = "#fff6c8";
const LABEL = "#dfe5ff";
/** 背景の小さな星（決まった場所） */
const DUST = Array.from({ length: 36 }, (_, i) => {
  const seed = (i * 2654435761) >>> 0;
  const hex = seed.toString(16).padStart(8, "0").repeat(8);
  return { x: unitOf(hex, 0), y: unitOf(hex, 1), d: Math.round(unitOf(hex, 2) * 2400) };
});

type StarItem = { pubkey: string; latest: NDKEvent; x: number; y: number; glow: number; fresh: number; labeled: boolean };

const Star = memo(function Star({ star, w, h }: { star: StarItem; w: number; h: number }) {
  const name = useName(star.pubkey);
  const size = Math.round(6 + 12 * star.glow);
  return (
    <Pressable
      testID="mode-stars-star"
      accessibilityRole="link"
      accessibilityLabel={t("{name} の星。押すと最新の投稿へ", { name })}
      onPress={() => openThread(star.latest.id)}
      hitSlop={10}
      style={{ position: "absolute", left: star.x * w - 20, top: star.y * h - 20, width: 40, alignItems: "center" }}
    >
      <Kick fire={star.fresh} kind="bump">
        <View style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}>
          <View style={{ position: "absolute", width: size * 2.4, height: size * 2.4, borderRadius: size * 1.2, backgroundColor: STAR, opacity: star.glow * 0.18 }} />
          <View testID={star.fresh > 0 ? "mode-stars-fresh" : undefined} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: STAR, opacity: star.glow }} />
        </View>
      </Kick>
      {star.labeled ? (
        <Txt numberOfLines={1} style={{ color: LABEL, width: 96, textAlign: "center", marginTop: -6 }} className="text-[10px]">
          {name}
        </Txt>
      ) : null}
    </Pressable>
  );
});

function StarsMode({ feed }: ViewModeProps) {
  const live = useScreenLive();
  // 新着をそのまま入れる（タイムラインが止めていった feed を、見えているあいだ動かす）
  useLiveFeed(feed);
  const keep = useModeFilter();
  const [size, setSize] = useState({ w: 0, h: 0 });
  // 開いた時刻。これより後に書かれた投稿の人が瞬く
  const [openedAt] = useState(() => Math.floor(Date.now() / 1000));
  // 人ごとの最新の投稿（新しく投稿した人から MAX_STARS 人）
  const latest = useMemo(() => {
    const by = new Map<string, NDKEvent>();
    for (const e of feed.events) {
      if (!isPlainNote(e) || !keep(e) || by.has(e.pubkey)) continue;
      by.set(e.pubkey, e);
      if (by.size >= MAX_STARS) break;
    }
    return [...by.values()];
  }, [feed.events, keep]);
  // 名前と一緒に出すので、確かめたものだけ
  const checked = useVerifiedOnly(latest);
  const ids = useMemo(() => checked.map((e) => e.id), [checked]);
  const stats = useModeStats(feed, ids);
  const freshBy = useMemo(() => {
    const out = new Map<string, number>();
    for (const e of feed.events) if ((e.created_at ?? 0) > openedAt && isPlainNote(e)) out.set(e.pubkey, (out.get(e.pubkey) ?? 0) + 1);
    return out;
  }, [feed.events, openedAt]);
  const stars = useMemo<StarItem[]>(() => {
    const score = (e: NDKEvent) => {
      const s = stats[e.id];
      return s ? s.likes + s.reposts + s.replies : 0;
    };
    const top = Math.max(0, ...checked.map(score));
    // 並びは公開鍵の順（場所を決める順番を、新着の入れ替わりで変えない）
    const sorted = [...checked].sort((a, b) => (a.pubkey < b.pubkey ? -1 : 1));
    const pos = starPositions(sorted.map((e) => e.pubkey));
    const glowOf = new Map(sorted.map((e) => [e.pubkey, starGlow(score(e), top)]));
    const bright = [...sorted].sort((a, b) => (glowOf.get(b.pubkey) ?? 0) - (glowOf.get(a.pubkey) ?? 0)).slice(0, LABELED).map((e) => e.pubkey);
    return sorted.map((e, i) => ({ pubkey: e.pubkey, latest: e, x: pos[i].x, y: pos[i].y, glow: glowOf.get(e.pubkey) ?? 0.3, fresh: freshBy.get(e.pubkey) ?? 0, labeled: bright.includes(e.pubkey) }));
  }, [checked, stats, freshBy]);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width !== size.w || height !== size.h) setSize({ w: width, h: height });
  };
  return (
    <View testID="mode-stars" style={{ flex: 1, backgroundColor: SKY, marginBottom: 0 }} onLayout={onLayout}>
      {size.w > 0
        ? DUST.map((d, i) => (
            <View
              key={i}
              style={[{ position: "absolute", left: d.x * size.w, top: d.y * size.h, width: 2, height: 2, borderRadius: 1, backgroundColor: STAR, opacity: 0.5 }, ...(live ? twinkleStyle(d.d) : [])]}
            />
          ))
        : null}
      {size.w > 0 ? stars.map((s) => <Star key={s.pubkey} star={s} w={size.w} h={Math.max(120, size.h - 90)} />) : null}
      {stars.length === 0 ? (
        <View className="mx-[16px] rounded-[12px] bg-panel" style={{ position: "absolute", left: 0, right: 0, top: 40 }}>
          {feed.eose ? <EmptyState title={t("まだ星がありません")} body={t("フォローの人が投稿すると、星になります")} /> : <Loading />}
        </View>
      ) : null}
      <Txt style={{ color: LABEL, position: "absolute", left: 12, bottom: 96, opacity: 0.7 }} className="text-[11px]">
        {t("明るい星ほど、反応の多い人です")}
      </Txt>
    </View>
  );
}

registerViewMode({ id: "stars", label: "星空モード", icon: "compass", play: "modeStars", Component: StarsMode }); // i18n-ignore
