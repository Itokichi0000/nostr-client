// 表示モードの入れもの。一覧（タイムライン）を包み、選んだモードの部品で描く。選べるモードが 1 つ（タイムラインだけ）なら、
// 何も足さずに中身をそのまま返す（遊び機能でモードをオンにしていない人には、何も変わらない）
import { useMemo, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { pickMode, playFeature, resolvePlay } from "@/lib/play/features";
import { usePlayFlags } from "@/lib/play/flags";
import type { NoteFeed } from "@/nostr/useNoteFeed";
import "./index";
import { viewModes, type ViewMode } from "./registry";

/** いま選べるモード（遊び機能でオンのもの。タイムラインはいつも先頭） */
export function useAvailableModes(): ViewMode[] {
  const on = usePlayFlags(useShallow((s) => s.on));
  return useMemo(() => viewModes().filter((m) => !m.play || resolvePlay(playFeature(m.play), on[m.play], false, Platform.OS)), [on]);
}

/** モードを選ぶ札の並び（選べるモードが 2 つ以上のときだけ出す） */
function ModeSwitch({ modes, current, onSelect }: { modes: ViewMode[]; current: string; onSelect: (id: string) => void }) {
  return (
    <ScrollView
      horizontal
      scrollsToTop={false}
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingVertical: 6 }}
      accessibilityRole="radiogroup"
      accessibilityLabel={t("表示モード")}
    >
      {modes.map((m) => {
        const selected = m.id === current;
        return (
          <Pressable
            key={m.id}
            accessibilityRole="radio"
            accessibilityLabel={t("表示モード：{name}", { name: t(m.label) })}
            accessibilityState={{ checked: selected }}
            aria-checked={selected}
            onPress={() => {
              if (selected) return;
              feedback.tap();
              onSelect(m.id);
            }}
            className={`h-[32px] flex-row items-center gap-[5px] rounded-full px-[12px] ${selected ? "bg-accent" : "bg-chip"}`}
          >
            <Icon name={m.icon} size={14} tone={selected ? "panel" : "sub"} />
            <Txt round tone={selected ? "panel" : "sub"} className="text-[13px]">
              {t(m.label)}
            </Txt>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/**
 * feedId：フィードの id（フィードごとに、選んだモードを覚える）。children：もとのタイムライン。
 * モードの部品には同じ feed を渡す（データを取るのは useNoteFeed の 1 か所のまま）
 */
export function ModeHost({ feed, feedId, children }: { feed: NoteFeed; feedId: string; children: ReactNode }) {
  const modes = useAvailableModes();
  const chosen = usePlayFlags((s) => s.modes[feedId]);
  const setMode = usePlayFlags((s) => s.setMode);
  if (modes.length < 2) return <>{children}</>;
  const id = pickMode(
    modes.map((m) => m.id),
    chosen,
  );
  const Body = modes.find((m) => m.id === id)?.Component;
  return (
    <View style={{ flex: 1 }}>
      <ModeSwitch modes={modes} current={id} onSelect={(next) => setMode(feedId, next)} />
      <View style={{ flex: 1, minHeight: 0 }}>{Body ? <Body feed={feed} feedId={feedId} /> : children}</View>
    </View>
  );
}
