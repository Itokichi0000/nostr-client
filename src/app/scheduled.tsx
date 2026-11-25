// 予約送信の一覧（投稿・DM・タイムカプセル）。取り消す・時刻を変える・いま送る
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo } from "react";
import { ScrollView, View } from "react-native";

import { useConversationName } from "@/components/dm/DmParts";
import { Icon, type IconName } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { chooseSendTime, formatSendTime, untilText } from "@/components/SendTimePicker";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { RowPress } from "@/components/motion";
import { useWriteAction } from "@/components/compose/writeAction";
import { useNow } from "@/lib/clock";
import { desktop } from "@/lib/desktop";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { cancelScheduled, rescheduleItem, sendScheduledNow, useSchedule, type ScheduledItem } from "@/nostr/schedule";
import { t } from "@/i18n";

function DmTarget({ conv }: { conv: string }) {
  const name = useConversationName(conv);
  return (
    <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
      {t("宛先：{name}", { name })}
    </Txt>
  );
}

function ItemRow({ item, now }: { item: ScheduledItem; now: number }) {
  const profiles = useUserProfilesStore((s) => s.profiles);
  const capsule = item.kind === "dm" && item.capsule;
  const icon: IconName = capsule ? "envelope" : item.kind === "dm" ? "mail" : "flame";
  const kindLabel = capsule ? t("タイムカプセル") : item.kind === "dm" ? "DM" : item.events.length > 1 ? t("連投 {n} つ", { n: item.events.length }) : t("投稿");
  const late = item.at < now;

  const menu = () =>
    openSheet({
      title: kindLabel,
      items: [
        {
          label: t("いま送る"),
          icon: "send",
          tone: "accent",
          onPress: () =>
            void sendScheduledNow(item.id).then(() => {
              const left = useSchedule.getState().items.find((i) => i.id === item.id);
              if (left?.error) toast(left.error, "error");
              else toast(t("送りました"));
            }),
        },
        {
          label: t("時刻を変える"),
          icon: "clock",
          onPress: () =>
            chooseSendTime({ capsule, initial: Math.max(item.at, now + 3600) }, (at) =>
              void rescheduleItem(item.id, at)
                .then(() => toast(t("{time} に変えました", { time: formatSendTime(at) })))
                .catch((e) => toast(e instanceof Error ? e.message : String(e), "error")),
            ),
        },
        ...(item.kind === "dm" ? [{ label: t("会話を開く"), icon: "mail" as const, onPress: () => router.push(`/dm/${item.prepared.message.peer}`) }] : []),
        {
          label: t("取り消す"),
          icon: "trash",
          tone: "hot",
          onPress: () =>
            Alert.alert(t("この予約を取り消しますか？"), t("署名した中身はこの端末から消え、送られません。"), [
              { text: t("やめる"), style: "cancel" },
              { text: t("取り消す"), style: "destructive", onPress: () => cancelScheduled(item.id) },
            ]),
        },
      ],
    });

  return (
    // 一覧の行はぼかした影でなく線で区切り、押すとふわっと塗る（ほかの一覧と同じ手ざわり）
    <RowPress
      radius={18}
      accessibilityRole="button"
      accessibilityLabel={`${kindLabel}、${formatSendTime(item.at)}。${item.preview}`}
      accessibilityHint={t("押すと、いま送る・時刻を変える・取り消すを選べます")}
      onPress={menu}
      className="flex-row gap-[12px] rounded-[18px] border border-line bg-panel px-[14px] py-[12px]"
    >
      <View className={`h-[38px] w-[38px] items-center justify-center rounded-full ${capsule ? "bg-accent" : "bg-soft"}`}>
        <Icon name={icon} size={18} tone={capsule ? "panel" : "accent"} />
      </View>
      <View className="flex-1 gap-[3px]">
        {/* 狭い幅・大きい文字では、送る状態を次の行へ送る（省かない） */}
        <View className="flex-row flex-wrap items-center" style={{ columnGap: 8, rowGap: 2 }}>
          <Txt round className="text-[13px]">
            {kindLabel}
          </Txt>
          <Txt tone={item.status === "failed" ? "hot" : late ? "hot" : "accent"} className="shrink text-[12px] font-bold">
            {item.status === "sending" ? t("送っています…") : item.status === "failed" ? t("送れませんでした") : late ? t("送るのを待っています") : untilText(item.at, now * 1000)}
          </Txt>
        </View>
        <Txt tone="sub" className="text-[12px]">
          {formatSendTime(item.at, now * 1000)}
          {item.kind === "note" && item.events[0] ? ` · ${displayName(profiles.get(item.owner), item.owner)}` : ""}
        </Txt>
        {item.kind === "dm" ? <DmTarget conv={item.prepared.message.peer} /> : null}
        <Txt className="text-[14px] leading-[20px]" numberOfLines={3}>
          {capsule ? t("（封をしています。届くまで相手には見えません）\n") : ""}
          {item.preview}
        </Txt>
        {item.error ? (
          <Txt tone="hot" className="text-[11.5px]" numberOfLines={2}>
            {item.error}
          </Txt>
        ) : null}
      </View>
    </RowPress>
  );
}

export default function ScheduledScreen() {
  const items = useSchedule((s) => s.items);
  const now = useNow();
  const sorted = useMemo(() => [...items].sort((a, b) => a.at - b.at), [items]);
  const write = useWriteAction();
  return (
    <ScreenFrame>
      <Window title={t("予約送信")} onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 14, gap: 10, flexGrow: 1 }}>
          <View className="flex-row items-start gap-[8px] rounded-[16px] bg-soft px-[12px] py-[10px]">
            <Icon name="clock" size={14} tone="accent" />
            <Txt className="flex-1 text-[12.5px] leading-[19px]">
              {desktop()
                ? t("予約は署名を済ませてこの Mac に置いてあります。Noroshi を閉じても裏で動き続け、時刻が来たら送ります（終了すると、次に開いたときに送ります）")
                : t("予約は署名を済ませてこの端末に置いてあります。時刻が来たとき Noroshi を開いていれば送ります。閉じていたら、次に開いたときに送ります")}
            </Txt>
          </View>
          {sorted.length === 0 ? (
            <EmptyState title={t("予約はありません")} body={t("投稿画面の「そのほか」→「予約して送る」や、DM の時計のボタンから予約できます")} action={write} />
          ) : (
            sorted.map((item) => <ItemRow key={item.id} item={item} now={now} />)
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
