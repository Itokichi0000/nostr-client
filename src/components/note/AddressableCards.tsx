// 置き換え型のイベントのカード：ライブ配信（NIP-53）・イベントの予定（NIP-52、参加の返事つき）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { useAccount, useCanSign } from "@/nostr/account";
import { naddrOf } from "@/nostr/addressable";
import { endLive, goLive } from "@/nostr/live";
import { parseCalendar, parseLive, sendRsvp, useMyRsvp, type Rsvp } from "@/nostr/calendar";
import { syncEventReminder } from "@/nostr/calendarEdit";
import { formatSendTime } from "@/components/SendTimePicker";
import { IMAGE_FADE_MS } from "@/lib/imageFade";
import { isEnglish, t } from "@/i18n";

const WEEK = "日月火水木金土"; // i18n-ignore（日本語の日付の形。英語は toLocaleDateString）

function when(start: number, allDay: boolean, end?: number): string {
  const d = new Date(start * 1000);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const day = isEnglish()
    ? d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) })
    : `${sameYear ? "" : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）`; // i18n-ignore（日本語の日付の形）
  if (allDay) return end && end > start + 86400 ? t("{day} から {n} 日間", { day, n: Math.round((end - start) / 86400) }) : day;
  const hm = (x: Date) => `${x.getHours()}:${String(x.getMinutes()).padStart(2, "0")}`;
  return end ? `${day} ${hm(d)}〜${hm(new Date(end * 1000))}` : `${day} ${hm(d)}`;
}

/** HLS（.m3u8）の配信は zap.stream で見られる。それ以外（YouTube など）は、その URL をそのまま開く */
const isHls = (url: string | undefined) => !!url && /\.m3u8(\?|$)/i.test(url);

/** 自分の配信のカードの下：ライブ中なら「配信を終える」、予定なら「いま始める」 */
function MyLiveActions({ event, status }: { event: NDKEvent; status: "live" | "planned" }) {
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<void>, done: string) => {
    setBusy(true);
    fn()
      .then(() => {
        feedback.sent();
        toast(done);
      })
      .catch((e: unknown) => {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      })
      .finally(() => setBusy(false));
  };
  return (
    <View className="flex-row gap-[8px] border-t border-line px-[12px] py-[8px]">
      {status === "planned" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("いま配信を始める")}
          disabled={busy}
          onPress={() => run(() => goLive(event), t("ライブ配信を始めました"))}
          className="flex-row items-center gap-[6px] rounded-full bg-hot px-[12px] py-[6px]"
        >
          <Icon name="live" size={13} tone="panel" />
          <Txt tone="panel" className="text-[12px] font-bold">
            {t("いま始める")}
          </Txt>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={status === "live" ? t("配信を終える") : t("配信の予定をやめる")}
        disabled={busy}
        onPress={() => run(() => endLive(event), status === "live" ? t("配信を終えました") : t("配信の予定をやめました"))}
        className="flex-row items-center gap-[6px] rounded-full border border-line px-[12px] py-[6px]"
      >
        <Icon name="close" size={13} tone="sub" />
        <Txt tone="sub" className="text-[12px] font-bold">
          {status === "live" ? t("配信を終える") : t("予定をやめる")}
        </Txt>
      </Pressable>
    </View>
  );
}

/** ライブ配信のカード。押すとアプリの中の配信の画面（映像とチャット。app/stream/[naddr].tsx）を開く */
export function LiveCard({ event }: { event: NDKEvent }) {
  const me = useAccount((s) => s.pubkey);
  const live = parseLive(event);
  if (!live) return null;
  const label = live.status === "live" ? t("ライブ中") : live.status === "planned" ? t("予定") : t("終了");
  const direct = live.streaming && !isHls(live.streaming) ? live.streaming : null;
  const naddr = naddrOf(event);
  return (
    <View className="overflow-hidden rounded-[16px] border border-line bg-panel">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={t("{label}：{title}。押すと配信の画面を開きます", { label, title: live.title })}
        onPress={() => router.push(`/stream/${naddr}`)}
        style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
      >
        {live.image ? <Image source={{ uri: live.image }} style={{ width: "100%", aspectRatio: 16 / 9 }} contentFit="cover" transition={IMAGE_FADE_MS} /> : null}
        <View className="gap-[4px] px-[12px] py-[10px]">
          <View className="flex-row items-center gap-[6px]">
            <View
              className={`flex-row items-center gap-[4px] rounded-full px-[8px] py-[2px] ${live.status === "live" ? "bg-hot" : "bg-chip"}`}
            >
              <Icon name="live" size={12} tone={live.status === "live" ? "panel" : "sub"} />
              <Txt tone={live.status === "live" ? "panel" : "sub"} className="text-[11px] font-bold">
                {label}
              </Txt>
            </View>
            {live.viewers ? (
              <Txt tone="sub" className="text-[11.5px]">
                {t("{n} 人が見ています", { n: live.viewers })}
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
              {live.status === "planned" && live.starts ? when(live.starts, false) : direct ? t("チャットを開く") : t("見る・チャット")}
            </Txt>
            <Icon name="chevron-right" size={13} tone="accent" />
          </View>
        </View>
      </Pressable>
      {event.pubkey === me && live.status !== "ended" ? <MyLiveActions event={event} status={live.status} /> : null}
    </View>
  );
}

const RSVPS: { s: Rsvp; label: string }[] = [
  { s: "accepted", label: "参加" }, // i18n-ignore（出すところで t() で訳す）
  { s: "tentative", label: "未定" }, // i18n-ignore（出すところで t() で訳す）
  { s: "declined", label: "不参加" }, // i18n-ignore（出すところで t() で訳す）
];

/** イベントの予定のカード。参加・未定・不参加を返せる。going：参加の人数（一覧でまとめて数えたもの） */
export function CalendarCard({ event, going, inDetail }: { event: NDKEvent; going?: number; inDetail?: boolean }) {
  const info = parseCalendar(event);
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const mine = useMyRsvp(info ? event : null, me);
  const [sent, setSent] = useState<Rsvp | null>(null);
  const [busy, setBusy] = useState(false);
  // Amethyst・記事と予定：ほかの端末で「参加」にした予定・書き直された予定も、始まる前に知らせる
  useEffect(() => {
    if (mine) syncEventReminder(event, mine);
  }, [event, mine]);
  if (!info) return null;
  const current = sent ?? mine;
  const reply = async (s: Rsvp) => {
    if (!canSign) {
      toast(t("返事は署名方式でログインすると出せます"), "error");
      return;
    }
    setBusy(true);
    try {
      await sendRsvp(event, s);
      setSent(s);
      feedback.sent();
      // 参加にしたら、始まる前に「通知」で知らせる（ほかの返事にしたら外す）
      const at = syncEventReminder(event, s, true);
      if (at) toast(t("{time}に知らせます", { time: formatSendTime(at) }));
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="overflow-hidden rounded-[16px] border border-line bg-panel" accessibilityLabel={t("イベント：{title}", { title: info.title })}>
      {info.image ? <Image source={{ uri: info.image }} style={{ width: "100%", aspectRatio: 2 }} contentFit="cover" transition={IMAGE_FADE_MS} /> : null}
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
            {t("場所：{place}", { place: info.location })}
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
              accessibilityLabel={t("{label}と返事する", { label: t(r.label) })}
              disabled={busy}
              onPress={() => void reply(r.s)}
              className={`rounded-full px-[12px] py-[5px] ${current === r.s ? "bg-accent" : "bg-chip"}`}
            >
              <Txt tone={current === r.s ? "panel" : "fg"} className="text-[12.5px] font-bold">
                {t(r.label)}
              </Txt>
            </Pressable>
          ))}
          <View className="flex-1" />
          {inDetail ? null : <Pressable
            accessibilityRole="link"
            accessibilityLabel={t("{title} のくわしいこと・参加する人を見る", { title: info.title })}
            hitSlop={6}
            onPress={() => router.push(`/event/${naddrOf(event)}`)}
            className="flex-row items-center gap-[2px] py-[5px]"
          >
            <Txt tone="sub" className="text-[12px]">
              {going ? t("{n} 人が参加", { n: going }) : t("くわしく")}
            </Txt>
            <Icon name="chevron-right" size={14} tone="sub" />
          </Pressable>}
        </View>
      </View>
    </View>
  );
}
