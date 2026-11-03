// 下書きの一覧。押すと投稿画面で続きを書ける
import { router } from "expo-router";
import { useMemo } from "react";
import { ScrollView, Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { useNow } from "@/lib/clock";
import { draftVisibleTo, putDraft, removeDraft, useDrafts, type Draft } from "@/lib/drafts";
import { relativeTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { useDraftPull } from "@/nostr/draftSync";
// Amethyst・細かい動き（書く）：左へはらって消す・消したら「元に戻す」
import { SwipeRow } from "@/components/SwipeRow";
import { toast } from "@/components/overlay/Toast";
import { feedback } from "@/lib/feedback";
import { useTheme } from "@/theme/ThemeProvider";

/** 下書きを消して、知らせに「元に戻す」を出す（消した下書きは、時刻もそのまま戻る） */
function removeWithUndo(d: Draft) {
  removeDraft(d.id, d.owner);
  feedback.pop(false);
  toast("下書きを消しました", "ok", { action: { label: "元に戻す", onPress: () => putDraft(d) }, ms: 6000 });
}

function open(d: Draft) {
  const params: Record<string, string> = { draft: d.id };
  if (d.reply) params.reply = d.reply;
  if (d.quote) params.quote = d.quote;
  if (d.community) params.community = d.community;
  router.push({ pathname: "/compose", params });
}

export default function DraftsScreen() {
  // このアカウントの下書き（と、前の版のアカウントのわからない下書き）だけ
  const me = useAccount((s) => s.pubkey);
  const all = useDrafts((s) => s.drafts);
  const drafts = useMemo(() => all.filter((d) => draftVisibleTo(d, me)), [all, me]);
  const now = useNow();
  // ほかの端末とそろえる（設定 → 投稿 でオンのとき）：開いたときに、ほかの端末の下書きを読む（NIP-37）
  const pull = useDraftPull();
  const { colors } = useTheme();
  return (
    <ScreenFrame>
      <Window title="下書き" onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 14, gap: 10, flexGrow: 1 }}>
          {pull.loading || pull.added > 0 ? (
            <Txt tone="sub" className="px-[4px] text-[12px]">
              {pull.loading ? "ほかの端末の下書きを読んでいます…" : `ほかの端末の下書きを ${pull.added} 件足しました`}
            </Txt>
          ) : null}
          {drafts.length === 0 ? (
            <EmptyState title="下書きはありません" body="投稿画面を閉じると、書きかけの文はここに残ります" />
          ) : (
            drafts.map((d) => (
              // 左へはらうと消す（消したあとに「元に戻す」）
              <SwipeRow key={d.id} right={{ icon: "trash", label: "消す", color: colors.hot, onAction: () => removeWithUndo(d) }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`下書き：${d.text.slice(0, 60)}`}
                accessibilityHint="押すと続きを書けます。左へはらうか長押しで消す"
                onPress={() => open(d)}
                onLongPress={() =>
                  Alert.alert("この下書きを消しますか？", undefined, [
                    { text: "やめる", style: "cancel" },
                    { text: "消す", style: "destructive", onPress: () => removeWithUndo(d) },
                  ])
                }
                className="flex-row gap-[12px] rounded-[18px] bg-panel px-[14px] py-[12px]"
                style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1, boxShadow: "0 2px 10px rgba(40,20,60,0.06)" })}
              >
                <Icon name={d.reply ? "reply" : d.quote ? "quote" : d.community ? "users" : "draft"} size={18} tone="accent" />
                <View className="flex-1 gap-[3px]">
                  <Txt tone="sub" className="text-[11.5px]">
                    {d.reply ? "返信" : d.quote ? "引用" : d.community ? "コミュニティ" : "投稿"} · {relativeTime(Math.floor(d.updatedAt / 1000), now)}
                  </Txt>
                  <Txt className="text-[14px] leading-[20px]" numberOfLines={4}>
                    {d.text}
                  </Txt>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="この下書きを消す"
                  hitSlop={8}
                  onPress={() => removeWithUndo(d)}
                  className="h-[28px] w-[28px] items-center justify-center rounded-full bg-chip"
                >
                  <Icon name="trash" size={14} tone="sub" />
                </Pressable>
              </Pressable>
              </SwipeRow>
            ))
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
