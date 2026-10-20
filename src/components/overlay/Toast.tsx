// 操作の結果を端末の出力のように数秒だけ出す（「> 投稿しました_」）。どこからでも toast() で出す
import { useEffect } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { create } from "zustand";

import { announce } from "@/lib/feedback";
import { useTheme } from "@/theme/ThemeProvider";
import { Cursor } from "../Cursor";
import { StepOpen } from "../motion";
import { Txt } from "../Txt";

type ToastState = { id: number; text: string; tone: "ok" | "error" } | null;

const useToast = create<{ toast: ToastState }>()(() => ({ toast: null }));
let seq = 0;

/** 結果を短く知らせる。スクリーンリーダーにも読み上げる */
export function toast(text: string, tone: "ok" | "error" = "ok") {
  seq += 1;
  useToast.setState({ toast: { id: seq, text, tone } });
  announce(text);
}

const SHOW_MS = 2400;

/** ルートに 1 つだけ置く。触っても下の画面に届く */
export function ToastHost() {
  const t = useToast((s) => s.toast);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!t) return;
    const id = setTimeout(() => useToast.setState((s) => (s.toast?.id === t.id ? { toast: null } : s)), SHOW_MS);
    return () => clearTimeout(id);
  }, [t]);

  if (!t) return null;
  const error = t.tone === "error";

  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", left: 14, right: 20, bottom: Math.max(insets.bottom, 22) + 84, zIndex: 40 }}
    >
      <StepOpen key={t.id}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderWidth: 2,
            borderColor: error ? colors.braise : colors.encre,
            backgroundColor: colors["bg-lo"],
            boxShadow: `4px 4px 0 ${error ? colors.rouille : colors.braise}`,
          }}
        >
          <Txt tone={error ? "braise" : "encre"} className="text-[13px]">
            {error ? "! " : "> "}
          </Txt>
          <Txt className="shrink text-[13px]" numberOfLines={2}>
            {t.text}
          </Txt>
          <Cursor tone={error ? "braise" : "encre"} className="text-[13px]" />
        </View>
      </StepOpen>
    </View>
  );
}
