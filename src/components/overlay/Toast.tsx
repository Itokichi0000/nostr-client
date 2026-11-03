// 操作の結果を端末の出力のように数秒だけ出す（「> 投稿しました_」）。どこからでも toast() で出す。
// 知らせは積み重ねて出す（Amethyst も知らせを上書きせずに並べる：ToastManager.kt）。エラーと、ボタンのある知らせは、
// あとから来たふつうの知らせで消さない（Zap の「送っています…」のすぐあとのエラーが、別の知らせで消えていた）
import { usePathname } from "expo-router";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { create } from "zustand";

import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useWide } from "@/hooks/useWide";
import { announce } from "@/lib/feedback";
import { say } from "@/lib/tone";
import { useTheme } from "@/theme/ThemeProvider";
import { Enter } from "../Enter";
import { Icon, type IconName } from "../icons/Icon";
import { PopIn } from "../motion";
import { Txt } from "../Txt";
import { useTopHost } from "./hostStack";

/** 知らせの右に出すボタン（「取り消す」「もう一度」など） */
type ToastAction = { label: string; onPress: () => void };
type ToastItem = { id: number; text: string; tone: "ok" | "error"; action?: ToastAction; ms?: number; icon?: IconName };

/** 出している知らせ（古いものが先）。同時に出すのは MAX_SHOWN まで */
const useToast = create<{ toasts: ToastItem[] }>()(() => ({ toasts: [] }));
let seq = 0;
const MAX_SHOWN = 3;

/** あとから来た知らせで消さないもの（エラー・ボタンのあるもの） */
const sticky = (t: ToastItem) => t.tone === "error" || !!t.action;

/** 結果を短く知らせる。スクリーンリーダーにも読み上げる */
/** icon：左の絵（ブックマークなど）。渡すと、知らせが出たあとにぽんと弾んで出る（Instagram の「保存しました」のように） */
export function toast(text: string, tone: "ok" | "error" = "ok", opts?: { action?: ToastAction; ms?: number; icon?: IconName }) {
  seq += 1;
  // アプリの口調（設定）。表にある文だけを変える（lib/tone.ts）
  const shown = say(text);
  const action = opts?.action ? { ...opts.action, label: say(opts.action.label) } : undefined;
  const item: ToastItem = { id: seq, text: shown, tone, action, ms: opts?.ms, icon: opts?.icon };
  useToast.setState((s) => {
    // 同じ文の知らせは出し直す（並べない）。ふつうの知らせは、前のふつうの知らせと入れ替える（エラー・ボタンのあるものは残す）
    let next = s.toasts.filter((t) => !(t.text === item.text && t.tone === item.tone) && (sticky(t) || sticky(item)));
    next = [...next, item];
    // 多すぎるときは、古いふつうの知らせから、なければ古いものから外す
    while (next.length > MAX_SHOWN) {
      const plain = next.findIndex((t) => !sticky(t));
      next.splice(plain >= 0 && plain < next.length - 1 ? plain : 0, 1);
    }
    return { toasts: next };
  });
  announce(shown);
  return seq;
}

/**
 * 出している知らせの文を変える（送っている途中の「写真を置いています（1/3）…」など）。
 * 閉じた（押して閉じた・時間が来た）知らせは出し直さない。出ていれば true
 */
export function updateToast(id: number, text: string): boolean {
  const shown = say(text);
  let found = false;
  useToast.setState((s) => {
    const i = s.toasts.findIndex((t) => t.id === id);
    if (i < 0) return s;
    found = true;
    if (s.toasts[i].text === shown) return s;
    const next = [...s.toasts];
    next[i] = { ...next[i], text: shown };
    return { toasts: next };
  });
  return found;
}

/** 出している知らせを閉じる（id を渡すと、それだけ。渡さなければ全部） */
export function dismissToast(id?: number) {
  useToast.setState((s) => {
    if (id === undefined) return s.toasts.length > 0 ? { toasts: [] } : s;
    return s.toasts.some((t) => t.id === id) ? { toasts: s.toasts.filter((t) => t.id !== id) } : s;
  });
}

/** 下のメニュー（TabBar）があるタブの画面。ここでは知らせをメニューの上に出す */
const TAB_ROUTES = new Set(["/", "/alerts", "/dm", "/me", "/profile"]);

const SHOW_MS = 2400;
/** エラーは読み終えられるよう長めに出す */
const SHOW_ERROR_MS = 5000;

/** ルートと、画面ごと重ねるシートの画面（ScreenOverlays）に置く。描くのはいちばん上のものだけ。触っても下の画面に届く */
export function ToastHost() {
  const top = useTopHost("toast");
  const all = useToast((s) => s.toasts);
  const toasts = top ? all : NONE;
  const insets = useSafeAreaInsets();
  const path = usePathname();
  const { wide } = useWide();
  // タブの画面では下のメニューにかぶらない高さに、ほかの画面（下のメニューがない）では画面の下に近づける
  const lift = !wide && TAB_ROUTES.has(path) ? 96 : 24;
  // キーボードが出ているときは、その上に出す（iPhone では画面の下の知らせがキーボードに隠れ、DM を打っているあいだの「送れませんでした」が見えなかった）
  const keyboard = useKeyboardInset();
  const bottom = keyboard > 0 ? keyboard + Math.max(insets.bottom, 12) + 8 : Math.max(insets.bottom, 12) + lift;

  if (toasts.length === 0) return null;
  return (
    <View
      // 知らせのないところは、触っても下の画面に届く
      pointerEvents="box-none"
      style={{ position: "absolute", left: 16, right: 16, bottom, zIndex: 40, alignItems: "center", gap: 8 }}
    >
      {toasts.map((t) => (
        <ToastBubble key={t.id} t={t} />
      ))}
    </View>
  );
}

const NONE: ToastItem[] = [];

/** 1 つの知らせ。時間が来たら自分で消える。エラー・ボタンのある知らせは、押すと閉じる */
function ToastBubble({ t }: { t: ToastItem }) {
  const { colors } = useTheme();
  useEffect(() => {
    const ms = t.ms ?? (t.tone === "error" ? SHOW_ERROR_MS : SHOW_MS);
    const id = setTimeout(() => dismissToast(t.id), ms);
    return () => clearTimeout(id);
  }, [t]);
  const error = t.tone === "error";
  const closable = sticky(t);
  return (
    // ふつうの知らせは触っても下の画面に届く。エラー・ボタンのある知らせだけ押せる
    <View pointerEvents={closable ? "box-none" : "none"} style={{ maxWidth: "100%" }}>
      <PopIn>
        <Pressable
          disabled={!closable}
          accessibilityRole={closable ? "alert" : undefined}
          accessibilityHint={closable ? "押すと閉じます" : undefined}
          onPress={() => dismissToast(t.id)}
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
          {t.icon ? (
            <Enter playKey={String(t.id)} kind="pop" delay={90}>
              <Icon name={t.icon} size={17} tone="panel" weight={2.4} />
            </Enter>
          ) : (
            <Icon name={error ? "close" : "flame"} size={16} tone="panel" />
          )}
          <Txt tone="panel" className="shrink text-[14px] font-bold" numberOfLines={3}>
            {t.text}
          </Txt>
          {t.action ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.action.label}
              hitSlop={10}
              onPress={() => {
                const action = t.action;
                dismissToast(t.id);
                action?.onPress();
              }}
              className="ml-[4px] rounded-full bg-accent px-[12px] py-[5px]"
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            >
              <Txt tone="panel" className="text-[13.5px] font-bold">
                {t.action.label}
              </Txt>
            </Pressable>
          ) : null}
        </Pressable>
      </PopIn>
    </View>
  );
}
