// スレッドの返信の左の線と、返信のかたまりをたたむ・開く札。
// 前は字下げ（3 段まで）の左に線を 1 本引くだけで、4 段より深い返信は見分けられず、行と行のあいだで線が切れていた。
// いまは深さの数だけ線を引く（3 段までは字下げ、それより深いものは細い間で線だけ増やす。6 本まで）。
// 開いた投稿とその祖先の列の線はアクセントの色にする（Amethyst の drawReplyLevel と同じ考え：ThreadModifiers.kt）
import { createContext, useContext, useState } from "react";
import { Pressable, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { useTheme } from "@/theme/ThemeProvider";
import { usePostLook } from "@/theme/usePostLook";
import { Enter } from "../Enter";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { t } from "@/i18n";

/** 字下げする深さ（それより深いものは線だけ足す） */
export const MAX_INDENT = 3;
/** 線を引く深さの上限 */
export const MAX_LINES = 6;
const STEP = 10;
const DEEP_STEP = 4;

/** 深さ d の返信の、左の空き（その深さの線の位置） */
export function threadIndent(depth: number): number {
  return Math.min(depth, MAX_INDENT) * STEP + Math.max(0, Math.min(depth, MAX_LINES) - MAX_INDENT) * DEEP_STEP;
}

/**
 * 行の左の線。path：この返信の祖先（深さ 1 から親まで。線は MAX_LINES 本までなので、その数まででよい）、self：この返信。
 * onPath：開いた投稿とその祖先（その列の線をアクセントの色にする）
 */
export function ThreadLines({ depth, path, self, onPath }: { depth: number; path: string[]; self: string; onPath: ReadonlySet<string> }) {
  const { colors } = useTheme();
  const n = Math.min(depth, MAX_LINES);
  if (n <= 0) return null;
  const lines = [];
  for (let k = 1; k <= n; k++) {
    // 深さ k の列は、深さ k の祖先（いちばん深い列は自分）のかたまりの線
    const owner = k === depth ? self : path[k - 1];
    const lit = !!owner && onPath.has(owner);
    lines.push(
      <View
        key={k}
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: threadIndent(k) - (k === n ? 2 : 1.5),
          width: k === n ? 2 : 1.5,
          borderRadius: 1,
          backgroundColor: lit ? colors.accent : colors.line,
          opacity: lit ? (k === n ? 0.85 : 0.55) : 1,
        }}
      />,
    );
  }
  return <>{lines}</>;
}

/** 開いた投稿とその祖先（区切りの線の色に使う。一覧の外から渡す） */
export const ThreadPathContext = createContext<ReadonlySet<string>>(new Set());

/** 返信と返信のあいだの区切り（FlashList の ItemSeparatorComponent）。線は切らずに通し、横の線は下の行の字下げから引く */
export function ThreadSeparator({ trailingItem }: { trailingItem?: { depth: number; path: string[]; event: { id: string } } }) {
  const { colors } = useTheme();
  const onPath = useContext(ThreadPathContext);
  const depth = trailingItem?.depth ?? 0;
  return (
    <View style={{ height: 1 }}>
      {trailingItem && depth > 0 ? <ThreadLines depth={depth} path={trailingItem.path} self={trailingItem.event.id} onPath={onPath} /> : null}
      <View style={{ height: 1, marginLeft: threadIndent(depth), backgroundColor: colors.line }} />
    </View>
  );
}

/**
 * 返信のかたまりをたたむ・開く札（子のある返信の下に出す）。押して替わったときだけ、札をふわっと入れ替える（ぱっと替えない。
 * 開いた返信は、スレッドの画面がそれぞれ下からふわっと出す）
 */
export function FoldChip({ count, folded, onToggle }: { count: number; folded: boolean; onToggle: () => void }) {
  const [plays, setPlays] = useState(0);
  const press = () => {
    feedback.tap();
    setPlays((n) => n + 1);
    onToggle();
  };
  return (
    <Enter playKey={plays > 0 ? `fold${plays}` : null} kind="fade">
      <FoldChipFace count={count} folded={folded} onPress={press} />
    </Enter>
  );
}

/** 札の左の空き：行の本文の頭（行の左右の余白＋アイコン＋間。NoteRow の並べ方と同じ数） */
const textLeft = (flat: boolean) => (flat ? 14 + 44 + 10 : 16 + 50 + 11);

function FoldChipFace({ count, folded, onPress: press }: { count: number; folded: boolean; onPress: () => void }) {
  const left = textLeft(usePostLook().layout === "flat");
  if (folded) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("{n} 件の返信を開く", { n: count })}
        hitSlop={6}
        onPress={press}
        className="mb-[8px] flex-row items-center gap-[4px] self-start rounded-full bg-soft px-[10px] py-[4px]"
        style={({ pressed }) => ({ marginLeft: left, opacity: pressed ? 0.6 : 1 })}
      >
        <Icon name="chevron-right" size={13} tone="accent" weight={2.4} />
        <Txt tone="accent" className="text-[12px] font-bold">
          {t("＋{n} 件の返信", { n: count })}
        </Txt>
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("返信 {n} 件をたたむ", { n: count })}
      hitSlop={6}
      onPress={press}
      className="mb-[6px] flex-row items-center gap-[3px] self-start px-[2px] py-[2px]"
      style={({ pressed }) => ({ marginLeft: left, opacity: pressed ? 0.5 : 0.85 })}
    >
      <Icon name="chevron-down" size={12} tone="sub" weight={2.2} />
      <Txt tone="sub" className="text-[11.5px]">
        {t("返信 {n} 件をたたむ", { n: count })}
      </Txt>
    </Pressable>
  );
}
