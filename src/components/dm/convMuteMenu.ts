// 会話の通知を切る期間を選ぶ（LINE・WhatsApp と同じ。期限が来たら自動で入る）
import { setMutedConv } from "@/nostr/dm/convPrefs";
import { openSheet } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { t } from "@/i18n";

const SPANS: { label: string; seconds: number | null }[] = [
  // i18n-ignore（出すときに t() を通す）
  { label: "1 時間", seconds: 3600 },
  // i18n-ignore
  { label: "8 時間", seconds: 8 * 3600 },
  // i18n-ignore
  { label: "1 週間", seconds: 7 * 86400 },
  // i18n-ignore
  { label: "ずっと", seconds: null },
];

export function openConvMuteMenu(conv: string) {
  openSheet({
    title: t("通知を切る期間"),
    items: SPANS.map((span) => ({
      label: t(span.label),
      icon: span.seconds ? ("clock" as const) : ("mute" as const),
      hint: span.seconds ? t("過ぎたら自動で通知が戻ります") : t("自分で入れ直すまで"),
      onPress: () => {
        setMutedConv(conv, true, span.seconds ? Math.floor(Date.now() / 1000) + span.seconds : undefined);
        toast(span.seconds ? t("{span} 通知を切りました", { span: t(span.label) }) : t("この会話の通知を切りました"));
      },
    })),
  });
}
