// 会話の通知を切る期間を選ぶ（LINE・WhatsApp と同じ。期限が来たら自動で入る）
import { setMutedConv } from "@/nostr/dm/convPrefs";
import { openSheet } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";

const SPANS: { label: string; seconds: number | null }[] = [
  { label: "1 時間", seconds: 3600 },
  { label: "8 時間", seconds: 8 * 3600 },
  { label: "1 週間", seconds: 7 * 86400 },
  { label: "ずっと", seconds: null },
];

export function openConvMuteMenu(conv: string) {
  openSheet({
    title: "通知を切る期間",
    items: SPANS.map((span) => ({
      label: span.label,
      icon: span.seconds ? ("clock" as const) : ("mute" as const),
      hint: span.seconds ? "過ぎたら自動で通知が戻ります" : "自分で入れ直すまで",
      onPress: () => {
        setMutedConv(conv, true, span.seconds ? Math.floor(Date.now() / 1000) + span.seconds : undefined);
        toast(span.seconds ? `${span.label} 通知を切りました` : "この会話の通知を切りました");
      },
    })),
  });
}
