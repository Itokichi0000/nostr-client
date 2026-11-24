// 下書きの一覧。押すと投稿画面で続きを書ける
import { router } from "expo-router";
import { useMemo } from "react";
import { type GestureResponderEvent, ScrollView, Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { RowPress } from "@/components/motion";
import { useWriteAction } from "@/components/compose/writeAction";
import { useNow } from "@/lib/clock";
import { draftVisibleTo, putDraft, removeDraft, useDrafts, type Draft } from "@/lib/drafts";
import { animateNextLayout } from "@/lib/layoutMotion";
import { relativeTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { useDraftPull } from "@/nostr/draftSync";
// Amethyst・細かい動き（書く）：左へはらって消す・消したら「元に戻す」
import { SwipeRow } from "@/components/SwipeRow";
import { toast } from "@/components/overlay/Toast";
import { feedback } from "@/lib/feedback";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";
// 投稿ルーレット（遊び機能 draftRoulette）：下書きからくじで 1 つ選んで、投稿画面を開く（送るのは本人）
import { Button } from "@/components/Button";
import { usePlay } from "@/lib/play/flags";
import { spinIndex } from "@/lib/play/roulette";
// 下書き供養（遊び機能 draftFuneral）：確かめてから、炎の演出で消す（消したあとも「元に戻す」が使える）
import { playFx } from "@/components/fx/fxBus";

/** 本文のない下書きに、本文の代わりに出すひとこと（写真だけ・投票の選択肢だけ） */
const emptyNote = (d: Draft) => (d.media?.length ? t("（写真だけ）") : t("（本文なし）"));

/** 前に当たった下書き（続けて同じものを選ばない） */
let lastSpun = "";

/** 下書きを消して、知らせに「元に戻す」を出す（消した下書きは、時刻もそのまま戻る） */
function removeWithUndo(d: Draft) {
  // 消した行のあとの下書きが、すっと詰まるように（iPhone。lib/layoutMotion.ts）
  animateNextLayout();
  removeDraft(d.id, d.owner);
  feedback.pop(false);
  const undo = () => {
    animateNextLayout();
    putDraft(d);
  };
  toast(t("下書きを消しました"), "ok", { action: { label: t("元に戻す"), onPress: undo }, ms: 6000 });
}

function mourn(d: Draft, at?: { x: number; y: number }) {
  Alert.alert(t("この下書きを供養しますか？"), t("炎で燃やして消します"), [
    { text: t("やめる"), style: "cancel" },
    {
      text: t("供養する"),
      style: "destructive",
      onPress: () => {
        removeDraft(d.id, d.owner);
        playFx({ kind: "fire", at, sound: "crackle", feel: "thud" });
        toast(t("下書きを供養しました。安らかに"), "ok", { action: { label: t("元に戻す"), onPress: () => putDraft(d) }, ms: 6000, icon: "flame" });
      },
    },
  ]);
}

const pointOf = (e: GestureResponderEvent) => ({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });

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
  const roulette = usePlay("draftRoulette");
  const funeral = usePlay("draftFuneral");
  const write = useWriteAction();
  const spin = () => {
    const d = drafts[spinIndex(drafts.length, Math.random, drafts.findIndex((x) => x.id === lastSpun))];
    if (!d) return;
    lastSpun = d.id;
    feedback.pop(true);
    toast(t("ルーレットで選びました。送るかどうかは、読んでから決めてください"));
    open(d);
  };
  return (
    <ScreenFrame>
      <Window title={t("下書き")} onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 14, gap: 10, flexGrow: 1 }}>
          {pull.loading || pull.added > 0 ? (
            <Txt tone="sub" className="px-[4px] text-[12px]">
              {pull.loading ? t("ほかの端末の下書きを読んでいます…") : t("ほかの端末の下書きを {n} 件足しました", { n: pull.added })}
            </Txt>
          ) : null}
          {roulette && drafts.length >= 2 ? <Button label={t("ルーレットで選ぶ")} icon="target" variant="accent" accessibilityHint={t("下書きからくじで 1 つ選んで、投稿画面を開きます（送りません）")} onPress={spin} /> : null}
          {drafts.length === 0 ? (
            <EmptyState title={t("下書きはありません")} body={t("投稿画面を閉じると、書きかけの文はここに残ります")} action={write} />
          ) : (
            drafts.map((d) => (
              // 左へはらうと消す（消したあとに「元に戻す」）
              <SwipeRow key={d.id} right={{ icon: "trash", label: t("消す"), color: colors.hot, onAction: () => removeWithUndo(d) }}>
              {/* 一覧の行はぼかした影でなく線で区切り、押すとふわっと塗る（ほかの一覧と同じ手ざわり） */}
              <RowPress
                radius={18}
                accessibilityRole="button"
                accessibilityLabel={
                  t("下書き：{text}", { text: d.text.trim() ? d.text.slice(0, 60) : emptyNote(d) }) + (d.media?.length ? t("、写真 {n} 枚", { n: d.media.length }) : "")
                }
                accessibilityHint={t("押すと続きを書けます。左へはらうか長押しで消す")}
                onPress={() => open(d)}
                // 消しても「元に戻す」が出るので、長押しでも確かめない（はらう・ごみ箱と同じ）
                onLongPress={() => removeWithUndo(d)}
                className="flex-row gap-[12px] rounded-[18px] border border-line bg-panel px-[14px] py-[12px]"
              >
                <View>
                  <Icon name={d.reply ? "reply" : d.quote ? "quote" : d.community ? "users" : "draft"} size={18} tone="accent" />
                </View>
                <View className="flex-1 gap-[3px]">
                  <Txt tone="sub" className="text-[11.5px]">
                    {d.reply ? t("返信") : d.quote ? t("引用") : d.community ? t("コミュニティ") : t("投稿")} · {relativeTime(Math.floor(d.updatedAt / 1000), now)}
                  </Txt>
                  {d.text.trim() ? (
                    <Txt className="text-[14px] leading-[20px]" numberOfLines={4}>
                      {d.text}
                    </Txt>
                  ) : (
                    <Txt tone="sub" className="text-[14px] leading-[20px]">
                      {emptyNote(d)}
                    </Txt>
                  )}
                  {/* 残してある投稿の設定（投票・閲覧注意・予約） */}
                  {d.opts?.poll || d.opts?.warning !== undefined || d.opts?.sendAt ? (
                    <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
                      {[d.opts.poll ? t("投票") : "", d.opts.warning !== undefined ? t("閲覧注意") : "", d.opts.sendAt ? t("予約") : ""].filter(Boolean).join(" · ")}
                    </Txt>
                  ) : null}
                  {d.media?.length ? (
                    <View className="flex-row items-center gap-[4px]">
                      <Icon name="image-plus" size={13} tone="sub" />
                      <Txt tone="sub" className="text-[11.5px]">
                        {t("写真 {n} 枚", { n: d.media.length })}
                      </Txt>
                    </View>
                  ) : null}
                </View>
                {funeral ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("この下書きを供養する")}
                    hitSlop={8}
                    onPress={(e) => mourn(d, pointOf(e))}
                    className="h-[28px] w-[28px] items-center justify-center rounded-full bg-chip"
                  >
                    <Icon name="flame" size={14} tone="hot" />
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("この下書きを消す")}
                  hitSlop={8}
                  onPress={() => removeWithUndo(d)}
                  className="h-[28px] w-[28px] items-center justify-center rounded-full bg-chip"
                >
                  <Icon name="trash" size={14} tone="sub" />
                </Pressable>
              </RowPress>
              </SwipeRow>
            ))
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
