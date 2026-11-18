// RPG モード（modeRPG）：画面の下のメッセージウィンドウで、投稿を 1 件ずつ（「〇〇の　ひとこと！」）。押すと次へ（長い本文はページごと）。
// 新しい投稿から古いほうへ進む。上に「一覧に戻る」（タイムラインのモードに戻す）。色はこのモードの中だけのもの（黒い地に白い枠と文字）。
// 動き続けるものは置かない（文字を 1 字ずつ出す演出もしない）
import { useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/Placeholders";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { usePlayFlags } from "@/lib/play/flags";
import { FONT_MONO } from "@/theme/fonts";
import { TIMELINE_MODE, registerViewMode, type ViewModeProps } from "../registry";
import { useLiveFeed } from "../modes2Feed";
import { modeText, openThread, useModeNotes, useName } from "../modeFeed";
import { rpgPages } from "../modesMath";

const WIN = { bg: "#05051a", line: "#ffffff", text: "#ffffff", dim: "#b8b8d0" } as const;
const MONO = { fontFamily: FONT_MONO, color: WIN.text, fontSize: 16, lineHeight: 26 } as const;
const WRAP = Platform.OS === "web" ? ({ overflowWrap: "anywhere", wordBreak: "break-word" } as object) : null;

function RpgMode({ feed, feedId }: ViewModeProps) {
  // 開いているあいだも新着を入れる（タイムラインは外れるときに feed を止めるので、そのままだと新着が溜まるだけだった）
  useLiveFeed(feed);
  const setMode = usePlayFlags((s) => s.setMode);
  const { shown, more } = useModeNotes(feed, { step: 20 });
  // 読んでいる投稿（id で覚える。新着が上に足されても、読んでいるものはそのまま）とページ
  const [at, setAt] = useState<{ id: string | null; page: number }>({ id: null, page: 0 });
  const index = Math.max(0, at.id ? shown.findIndex((e) => e.id === at.id) : 0);
  const event = shown[index];
  const pages = useMemo(() => (event ? rpgPages(modeText(event), 70) : [""]), [event]);
  const page = Math.min(at.page, pages.length - 1);
  const name = useName(event?.pubkey ?? "0".repeat(64));

  const next = () => {
    if (!event) return;
    feedback.tap();
    if (page + 1 < pages.length) return setAt({ id: event.id, page: page + 1 });
    const after = shown[index + 1];
    if (after) setAt({ id: after.id, page: 0 });
    // 残りが少なくなったら、先を読んでおく
    if (index + 4 >= shown.length) more();
  };
  const prev = () => {
    if (!event) return;
    feedback.tap();
    if (page > 0) return setAt({ id: event.id, page: page - 1 });
    const before = shown[index - 1];
    if (before) setAt({ id: before.id, page: 0 });
  };
  const last = !shown[index + 1] && page + 1 >= pages.length;

  return (
    <View testID="mode-rpg" className="flex-1" style={{ paddingBottom: 96 }}>
      <View className="flex-row items-center justify-between px-[12px] py-[6px]">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("一覧に戻る")}
          onPress={() => setMode(feedId, TIMELINE_MODE)}
          hitSlop={8}
          className="flex-row items-center gap-[4px] rounded-full bg-chip px-[12px] py-[6px]"
        >
          <Icon name="chevron-left" size={14} tone="sub" />
          <Txt tone="sub" className="text-[13px]">
            {t("一覧に戻る")}
          </Txt>
        </Pressable>
        {event ? (
          <Txt tone="sub" className="text-[12px]">
            {t("{n} / {total}", { n: index + 1, total: shown.length })}
          </Txt>
        ) : null}
      </View>
      {!event ? (
        feed.eose ? (
          <EmptyState title={t("投稿がありません")} />
        ) : (
          <View className="p-[16px]">
            <Loading />
          </View>
        )
      ) : (
        <>
          {/* 話している人（大きなアイコン） */}
          <View className="flex-1 items-center justify-center">
            <Avatar pubkey={event.pubkey} size={96} radius={12} />
          </View>
          <View className="px-[12px]">
            <Pressable
              testID="mode-rpg-window"
              accessibilityRole="button"
              accessibilityLabel={t("{name}の ひとこと。押すと次へ", { name })}
              onPress={next}
              style={({ pressed }) => ({
                backgroundColor: WIN.bg,
                borderColor: WIN.line,
                borderWidth: 4,
                borderRadius: 10,
                padding: 14,
                minHeight: 150,
                opacity: pressed ? 0.85 : 1,
              })}
            >
              <Text style={[MONO, { fontWeight: "700", marginBottom: 6 }]} numberOfLines={1}>
                {t("{name}の　ひとこと！", { name })}
              </Text>
              <Text testID="mode-rpg-text" style={[MONO, WRAP]}>
                {pages[page]}
              </Text>
              <Text style={[MONO, { alignSelf: "flex-end", color: WIN.dim }]} accessible={false}>
                {last ? t("おわり") : "▼"}
              </Text>
            </Pressable>
            <View className="flex-row justify-between pt-[8px]">
              <Pressable accessibilityRole="button" accessibilityLabel={t("ひとつ前へ")} onPress={prev} hitSlop={8} className="rounded-full bg-chip px-[14px] py-[6px]">
                <Txt tone="sub" className="text-[13px]">
                  {t("◀ もどる")}
                </Txt>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t("投稿を開く")} onPress={() => openThread(event.id)} hitSlop={8} className="rounded-full bg-chip px-[14px] py-[6px]">
                <Txt tone="sub" className="text-[13px]">
                  {t("しらべる（投稿を開く）")}
                </Txt>
              </Pressable>
            </View>
          </View>
        </>
      )}
    </View>
  );
}

registerViewMode({ id: "rpg", label: "RPG モード", icon: "flag", play: "modeRPG", Component: RpgMode }); // i18n-ignore
