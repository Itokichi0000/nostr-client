// 操作の結果を端末の出力のように数秒だけ出す（「> 投稿しました_」）。どこからでも toast() で出す
import { usePathname } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { create } from "zustand";

import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useWide } from "@/hooks/useWide";
import { announce } from "@/lib/feedback";
import { useTheme } from "@/theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { PopIn } from "../motion";
import { Txt } from "../Txt";
import { useTopHost } from "./hostStack";

type ToastState = { id: number; text: string; tone: "ok" | "error" } | null;

const useToast = create<{ toast: ToastState }>()(() => ({ toast: null }));
let seq = 0;

/** 結果を短く知らせる。スクリーンリーダーにも読み上げる */
export function toast(text: string, tone: "ok" | "error" = "ok") {
  seq += 1;
  useToast.setState({ toast: { id: seq, text, tone } });
  announce(text);
}

/** 下のメニュー（TabBar）があるタブの画面。ここでは知らせをメニューの上に出す */
const TAB_ROUTES = new Set(["/", "/alerts", "/dm", "/me"]);

const SHOW_MS = 2400;
/** エラーは読み終えられるよう長めに出す */
const SHOW_ERROR_MS = 5000;

/** ルートと、画面ごと重ねるシートの画面（ScreenOverlays）に置く。描くのはいちばん上のものだけ。触っても下の画面に届く */
export function ToastHost() {
  const top = useTopHost("toast");
  const current = useToast((s) => s.toast);
  const t = top ? current : null;
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const path = usePathname();
  const { wide } = useWide();
  // タブの画面では下のメニューにかぶらない高さに、ほかの画面（下のメニューがない）では画面の下に近づける
  const lift = !wide && TAB_ROUTES.has(path) ? 96 : 24;
  // キーボードが出ているときは、その上に出す（iPhone では画面の下の知らせがキーボードに隠れ、DM を打っているあいだの「送れませんでした」が見えなかった）
  const keyboard = useKeyboardInset();
  const bottom = keyboard > 0 ? keyboard + Math.max(insets.bottom, 12) + 8 : Math.max(insets.bottom, 12) + lift;

  useEffect(() => {
    if (!t) return;
    const ms = t.tone === "error" ? SHOW_ERROR_MS : SHOW_MS;
    const id = setTimeout(() => useToast.setState((s) => (s.toast?.id === t.id ? { toast: null } : s)), ms);
    return () => clearTimeout(id);
  }, [t]);

  if (!t) return null;
  const error = t.tone === "error";

  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", left: 16, right: 16, bottom, zIndex: 40, alignItems: "center" }}
    >
      <PopIn key={t.id}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 16,
            paddingVertical: 11,
            borderRadius: 22,
            backgroundColor: error ? colors.hot : colors.fg,
            boxShadow: "0 8px 24px rgba(20,10,40,0.25)",
          }}
        >
          <Icon name={error ? "close" : "flame"} size={16} tone="panel" />
          <Txt tone="panel" className="shrink text-[14px] font-bold" numberOfLines={3}>
            {t.text}
          </Txt>
        </View>
      </PopIn>
    </View>
  );
}
