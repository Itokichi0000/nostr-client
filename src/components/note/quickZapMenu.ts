// ⚡ の長押し（Amethyst・細かい動き（書く））：設定の「Zap の金額の並び」から金額を選んで、すぐ送る。
// いつもの金額（設定の「既定の金額」）をいちばん上に。押しまちがいで送らないよう、長押しだけでは送らない
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";

import { formatNumber } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useUxPrefs } from "@/lib/uxPrefs";
import { openSheet, type SheetItem } from "../overlay/ActionSheet";
import { quickZap } from "./noteMenu";
import { t } from "@/i18n";

export function openQuickZapMenu(event: NDKEvent, name?: string) {
  const usual = usePrefs.getState().zapAmount;
  const presets = useUxPrefs.getState().zapPresets;
  // いつもの金額を先に（並びになくても出す）、ほかは小さい順
  const amounts = [usual, ...presets.filter((n) => n !== usual)];
  const items: SheetItem[] = amounts.map((sats) => ({
    label: `${formatNumber(sats)} sats`,
    icon: "zap",
    tone: sats === usual ? "accent" : undefined,
    hint: sats === usual ? t("いつもの金額") : undefined,
    onPress: () => void quickZap(event, sats),
  }));
  items.push({
    label: t("金額とひとことを決めて送る…"),
    icon: "edit",
    onPress: () => router.push({ pathname: "/zap", params: { event: event.id } }),
  });
  openSheet({ title: name ? t("{name} にすぐ Zap", { name }) : t("すぐ Zap"), items });
}
