// 遊び機能「狼煙ボタン」（beacon・初期オン）：ホームの見出しの右に、炎の小さなボタン。押すと「今ひま」「いるよ」「話そう」などの
// 合図のプリセットが並び、1 回押すだけで空の合図（NIP-38 kind 30315・d "general"・NIP-40 の期限 1〜3 時間）を上げる。
// - 合図は前からある nostr/status.ts の setStatus を使う（ほかのクライアントでも名前の横に出る。タイムラインに投稿は流さない）
// - リレーが受け取ったあとに、ボタンのところから煙を 1 回上げる（playFx の smoke）
// - 読み取り専用のときもボタンは出し、押したらわけを出す（10-28 章）
import { useRef } from "react";
import { Pressable, View } from "react-native";

import { playFx } from "@/components/fx/fxBus";
import { Txt } from "@/components/Txt";
import { useSimpleMode } from "@/lib/simpleMode";
import { explainReadonly, runAction } from "@/components/note/noteMenu";
import { openSheet } from "@/components/overlay/ActionSheet";
import { Icon } from "@/components/icons/Icon";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { usePlay } from "@/lib/play/flags";
import { useAccount, useCanSign } from "@/nostr/account";
import type { ChatDuration } from "@/nostr/presenceMath";
import { setChat, setStatus, useStatus } from "@/nostr/status";
import { useTheme } from "@/theme/ThemeProvider";

/**
 * 狼煙のプリセット（言葉は上げるときに t() で、選んだ人の言葉にする）。
 * chat：話しかけてほしい合図は、DM の上の列の「今ひま」（d = noroshi-chat。10-108 章）も同じ長さで出す
 */
export const BEACON_PRESETS: { text: string; hours: number; chat?: ChatDuration }[] = [
  { text: "🔥 今ひま", hours: 1, chat: "1h" }, // i18n-ignore
  { text: "👋 いるよ", hours: 2 }, // i18n-ignore
  { text: "💬 話そう", hours: 1, chat: "1h" }, // i18n-ignore
  { text: "🎲 だれか遊ぼう", hours: 3, chat: "3h" }, // i18n-ignore
];

const hoursLabel = (h: number) => t("{n} 時間で消えます", { n: h });

export function BeaconButton() {
  const on = usePlay("beacon");
  const me = useAccount((s) => s.pubkey);
  return on && me ? <Button me={me} /> : null;
}

function Button({ me }: { me: string }) {
  const { colors } = useTheme();
  const canSign = useCanSign();
  const mine = useStatus(me);
  const simple = useSimpleMode();
  const ref = useRef<View>(null);

  const smoke = () =>
    ref.current?.measureInWindow((x, y, w, h) => {
      playFx({ kind: "smoke", at: Number.isFinite(x) ? { x: x + w / 2, y: y + h / 2 } : undefined, strength: 2, sound: "puff" });
    });

  const raise = (text: string, hours: number, chat?: ChatDuration) => {
    feedback.pop();
    runAction(
      async () => {
        await setStatus(me, text, hours);
        if (chat) await setChat(me, text, chat);
      },
      t("狼煙を上げました：{text}", { text }),
      smoke,
    );
  };

  const open = () => {
    if (!canSign) {
      explainReadonly();
      return;
    }
    feedback.tap();
    openSheet({
      title: mine ? t("いまの合図：{text}", { text: mine.text }) : t("狼煙を上げる"),
      items: [
        ...BEACON_PRESETS.map((p) => ({ label: t(p.text), icon: "flame" as const, hint: hoursLabel(p.hours), onPress: () => raise(t(p.text), p.hours, p.chat) })),
        ...(mine ? [{ label: t("合図を下ろす"), icon: "close" as const, tone: "hot" as const, onPress: () => runAction(() => setStatus(me, ""), t("合図を下ろしました")) }] : []),
      ],
    });
  };

  return (
    <View ref={ref} collapsable={false}>
      <Pressable
        testID="beacon-button"
        accessibilityRole="button"
        accessibilityLabel={mine ? t("狼煙ボタン（いまの合図：{text}）", { text: mine.text }) : t("狼煙ボタン：合図をすぐ上げる")}
        hitSlop={8}
        onPress={open}
        className={simple ? "h-[30px] flex-row items-center gap-[5px] rounded-full px-[10px]" : "h-[30px] w-[30px] items-center justify-center rounded-full"}
        style={{ backgroundColor: mine ? colors.soft : colors.chip }}
      >
        {/* ロゴ・投稿のボタンと同じ炎にしない（見出しに炎が並ぶと、投稿のボタンと取りちがえる）。合図が広がる波の絵に
            （メガホンは広場の「話題のカード」のボタンと並んでしまう）。
            Web では absolute の点が svg の上に正しく重なるよう、アイコンを View で包む */}
        <View>
          <Icon name="live" size={16} tone={mine ? "accent" : "fg"} />
        </View>
        {/* かんたん表示では、絵だけでは何かわからないので名前を付ける（見出しのリレーの札を出さないぶん、幅がある） */}
        {simple ? (
          <Txt className="text-[12px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.15} tone={mine ? "accent" : "fg"}>
            {t("合図")}
          </Txt>
        ) : null}
        {mine ? (
          <View
            pointerEvents="none"
            className="bg-accent"
            style={{ position: "absolute", top: 1, right: 1, width: 7, height: 7, borderRadius: 4, borderWidth: 1, borderColor: colors.panel }}
          />
        ) : null}
      </Pressable>
    </View>
  );
}
