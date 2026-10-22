// 投票（NIP-88）のカード。まだ入れていなければ選択肢を押して投票、入れたら・締め切ったら結果の棒グラフ
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { useCanSign } from "@/nostr/account";
import { usePollResults, vote, type Poll } from "@/nostr/polls";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "../Button";
import { Icon } from "../icons/Icon";
import { toast } from "../overlay/Toast";
import { Txt } from "../Txt";
import { explainReadonly } from "./noteMenu";

/** 締め切りまでの残り（「あと 3 時間」） */
function remaining(endsAt: number, now: number): string {
  const s = endsAt - now;
  if (s <= 0) return "締め切りました";
  if (s < 3600) return `あと ${Math.max(1, Math.round(s / 60))} 分`;
  if (s < 86400 * 2) return `あと ${Math.round(s / 3600)} 時間`;
  return `あと ${Math.round(s / 86400)} 日`;
}

export function PollCard({ event, poll }: { event: NDKEvent; poll: Poll }) {
  const { colors } = useTheme();
  const canSign = useCanSign();
  const now = useNow();
  const r = usePollResults(event, poll);
  const [picked, setPicked] = useState<string[]>([]);
  const [peek, setPeek] = useState(false);
  const [sending, setSending] = useState(false);
  const showResults = r.ended || !!r.mine || peek;
  const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
  const top = Math.max(0, ...Object.values(r.counts));

  const send = (ids: string[]) => {
    if (!canSign) return explainReadonly();
    if (sending) return;
    setSending(true);
    feedback.tap();
    vote(event, poll, ids)
      .then(() => feedback.sent())
      .catch((e: unknown) => {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      })
      .finally(() => setSending(false));
  };

  const press = (id: string) => {
    if (!canSign) return explainReadonly();
    if (!poll.multiple) return send([id]);
    feedback.tap();
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };

  return (
    <View className="gap-[8px] rounded-[18px] rounded-tl-[6px] border border-line p-[12px]">
      <View className="flex-row items-center gap-[6px]">
        <View className="h-[22px] w-[22px] items-center justify-center rounded-full bg-soft">
          <Icon name="poll" size={13} tone="accent" weight={2.4} />
        </View>
        <Txt tone="sub" className="text-[12px] font-bold">
          {poll.multiple ? "投票 · いくつでも選べます" : "投票 · 1 つ選ぶ"}
        </Txt>
      </View>
      {poll.options.map((o) => {
        const n = r.counts[o.id] ?? 0;
        const pct = total > 0 ? Math.round((n / (poll.multiple ? Math.max(r.voters, 1) : total)) * 100) : 0;
        const mine = r.mine?.includes(o.id) ?? false;
        if (showResults) {
          const lead = n > 0 && n === top;
          return (
            <View
              key={o.id}
              accessibilityLabel={`${o.label}、${n}票、${pct}パーセント${mine ? "、自分の票" : ""}`}
              className="min-h-[38px] justify-center overflow-hidden rounded-[12px] bg-chip"
            >
              <Animated.View
                entering={FadeIn.duration(260)}
                style={{
                  position: "absolute",
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: `${Math.max(pct, n > 0 ? 3 : 0)}%`,
                  backgroundColor: lead ? colors.accent : colors.soft,
                  opacity: lead ? 0.28 : 1,
                }}
              />
              <View className="flex-row items-center gap-[6px] px-[12px] py-[8px]">
                {mine ? <Icon name="check" size={15} tone="accent" weight={2.6} /> : null}
                <Txt className={`flex-1 text-[14px] ${lead ? "font-bold" : ""}`}>{o.label}</Txt>
                <Txt tone={lead ? "accent" : "sub"} className="text-[13px] font-bold">
                  {pct}%
                </Txt>
              </View>
            </View>
          );
        }
        const on = picked.includes(o.id);
        return (
          <Pressable
            key={o.id}
            accessibilityRole={poll.multiple ? "checkbox" : "button"}
            accessibilityState={poll.multiple ? { checked: on } : undefined}
            accessibilityLabel={poll.multiple ? o.label : `${o.label} に投票`}
            disabled={sending}
            onPress={() => press(o.id)}
            className={`min-h-[38px] flex-row items-center gap-[8px] rounded-[12px] px-[12px] py-[8px] ${on ? "bg-soft" : "bg-chip"}`}
            style={({ pressed }) => ({ opacity: pressed || sending ? 0.7 : 1, borderWidth: 1.5, borderColor: on ? colors.accent : "transparent" })}
          >
            <View
              className={`h-[18px] w-[18px] items-center justify-center ${poll.multiple ? "rounded-[5px]" : "rounded-full"} ${on ? "bg-accent" : ""}`}
              style={on ? undefined : { borderWidth: 1.5, borderColor: colors.sub }}
            >
              {on ? <Icon name="check" size={12} tone="panel" weight={3} /> : null}
            </View>
            <Txt className="flex-1 text-[14px]">{o.label}</Txt>
          </Pressable>
        );
      })}
      <View className="flex-row items-center gap-[8px]">
        <Txt tone="sub" className="flex-1 text-[12px]">
          {r.voters} 人が投票{poll.endsAt ? ` · ${remaining(poll.endsAt, now)}` : ""}
        </Txt>
        {!showResults ? (
          <Pressable accessibilityRole="button" onPress={() => setPeek(true)} hitSlop={8}>
            <Txt tone="sub" className="text-[12px] font-bold underline">
              結果を見る
            </Txt>
          </Pressable>
        ) : peek && !r.mine && !r.ended ? (
          <Pressable accessibilityRole="button" onPress={() => setPeek(false)} hitSlop={8}>
            <Txt tone="accent" className="text-[12px] font-bold">
              投票にもどる
            </Txt>
          </Pressable>
        ) : null}
        {poll.multiple && !showResults ? (
          <Button
            size="sm"
            variant="primary"
            icon="check"
            label={sending ? "送っています…" : "投票する"}
            disabled={sending}
            onPress={() => (picked.length === 0 ? toast("選択肢を選んでください", "error") : send(picked))}
          />
        ) : null}
      </View>
    </View>
  );
}
