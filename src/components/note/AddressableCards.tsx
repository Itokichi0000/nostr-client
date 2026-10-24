// 置き換え型のイベントのカード：ライブ配信（NIP-53）・イベントの予定（NIP-52、参加の返事つき）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { openUrl } from "@/lib/openUrl";
import { useAccount, useCanSign } from "@/nostr/account";
import { naddrOf } from "@/nostr/addressable";
import { parseCalendar, parseLive, sendRsvp, useMyRsvp, type Rsvp } from "@/nostr/calendar";

const WEEK = "日月火水木金土";

function when(start: number, allDay: boolean, end?: number): string {
  const d = new Date(start * 1000);
  const day = `${d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）`;
  if (allDay) return end && end > start + 86400 ? `${day} から ${Math.round((end - start) / 86400)} 日間` : day;
  const hm = (t: Date) => `${t.getHours()}:${String(t.getMinutes()).padStart(2, "0")}`;
  return end ? `${day} ${hm(d)}〜${hm(new Date(end * 1000))}` : `${day} ${hm(d)}`;
}

/** ライブ配信のカード。押すと配信のページ（zap.stream）を開く */
export function LiveCard({ event }: { event: NDKEvent }) {
  const live = parseLive(event);
  if (!live) return null;
  const label = live.status === "live" ? "ライブ中" : live.status === "planned" ? "予定" : "終了";
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${label}：${live.title}。押すと配信を開きます`}
      onPress={() => openUrl(`https://zap.stream/${naddrOf(event)}`)}
      className="overflow-hidden rounded-[16px] border border-line bg-panel"
      style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
    >
      {live.image ? <Image source={{ uri: live.image }} style={{ width: "100%", aspectRatio: 16 / 9 }} contentFit="cover" /> : null}
      <View className="gap-[4px] px-[12px] py-[10px]">
        <View className="flex-row items-center gap-[6px]">
          <View className={`flex-row items-center gap-[4px] rounded-full px-[8px] py-[2px] ${live.status === "live" ? "bg-hot" : "bg-chip"}`}>
            <Icon name="live" size={12} tone={live.status === "live" ? "panel" : "sub"} />
            <Txt tone={live.status === "live" ? "panel" : "sub"} className="text-[11px] font-bold">
              {label}
            </Txt>
          </View>
          {live.viewers ? (
            <Txt tone="sub" className="text-[11.5px]">
              {live.viewers} 人が見ています
            </Txt>
          ) : null}
        </View>
        <Txt className="text-[15px] font-bold" numberOfLines={2}>
          {live.title}
        </Txt>
        {live.summary ? (
          <Txt tone="sub" className="text-[12.5px] leading-[18px]" numberOfLines={2}>
            {live.summary}
          </Txt>
        ) : null}
        <View className="flex-row items-center gap-[4px]">
          {[event.pubkey, ...live.participants.filter((p) => p !== event.pubkey)].slice(0, 5).map((p) => (
            <Avatar key={p} pubkey={p} size={18} />
          ))}
          <View className="flex-1" />
          <Txt tone="accent" className="text-[12px] font-bold">
            {live.status === "planned" && live.starts ? when(live.starts, false) : "zap.stream で開く"}
          </Txt>
          <Icon name="external" size={13} tone="accent" />
        </View>
      </View>
    </Pressable>
  );
}

const RSVPS: { s: Rsvp; label: string }[] = [
  { s: "accepted", label: "参加" },
  { s: "tentative", label: "未定" },
  { s: "declined", label: "不参加" },
];

/** イベントの予定のカード。参加・未定・不参加を返せる */
export function CalendarCard({ event }: { event: NDKEvent }) {
  const info = parseCalendar(event);
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const mine = useMyRsvp(info ? event : null, me);
  const [sent, setSent] = useState<Rsvp | null>(null);
  const [busy, setBusy] = useState(false);
  if (!info) return null;
  const current = sent ?? mine;
  const reply = async (s: Rsvp) => {
    if (!canSign) {
      toast("返事は署名方式でログインすると出せます", "error");
      return;
    }
    setBusy(true);
    try {
      await sendRsvp(event, s);
      setSent(s);
      feedback.sent();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="overflow-hidden rounded-[16px] border border-line bg-panel" accessibilityLabel={`イベント：${info.title}`}>
      {info.image ? <Image source={{ uri: info.image }} style={{ width: "100%", aspectRatio: 2 }} contentFit="cover" /> : null}
      <View className="gap-[6px] px-[12px] py-[10px]">
        <View className="flex-row items-center gap-[6px]">
          <Icon name="calendar" size={14} tone="accent" />
          <Txt tone="accent" className="text-[12.5px] font-bold">
            {when(info.start, info.allDay, info.end)}
          </Txt>
        </View>
        <Txt className="text-[15px] font-bold" numberOfLines={2}>
          {info.title}
        </Txt>
        {info.location ? (
          <Txt tone="sub" className="text-[12.5px]" numberOfLines={1}>
            場所：{info.location}
          </Txt>
        ) : null}
        {info.summary ? (
          <Txt tone="sub" className="text-[12.5px] leading-[18px]" numberOfLines={3}>
            {info.summary}
          </Txt>
        ) : null}
        <View className="flex-row gap-[6px] pt-[2px]">
          {RSVPS.map((r) => (
            <Pressable
              key={r.s}
              accessibilityRole="button"
              accessibilityState={{ selected: current === r.s, disabled: busy }}
              accessibilityLabel={`${r.label}と返事する`}
              disabled={busy}
              onPress={() => void reply(r.s)}
              className={`rounded-full px-[12px] py-[5px] ${current === r.s ? "bg-accent" : "bg-chip"}`}
            >
              <Txt tone={current === r.s ? "panel" : "fg"} className="text-[12.5px] font-bold">
                {r.label}
              </Txt>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}
