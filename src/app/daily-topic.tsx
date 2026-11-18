// 今日のお題（遊び機能 dailyTopic。初期オフ）：アプリの中の表（lib/play/dailyTopics.ts）から、日本時間の日付で 1 つ決める。
// だれが見ても同じお題（lib/play/collectMath.ts の topicIndex）。「このお題で書く」で、お題を入れた投稿画面を開く（送るのは本人）。
// どこにも問い合わせない
import { router } from "expo-router";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { PlayOff } from "@/components/collect/PlayOff";
import { Icon } from "@/components/icons/Icon";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { isEnglish, t } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { goBack } from "@/lib/nav";
import { jstDay, topicIndex } from "@/lib/play/collectMath";
import { DAILY_TOPICS } from "@/lib/play/dailyTopics";
import { usePlay } from "@/lib/play/flags";
import { useSkin, useTheme } from "@/theme/ThemeProvider";

/** その日のお題（画面の言葉で） */
function topicOf(day: string): string {
  const pair = DAILY_TOPICS[topicIndex(day, DAILY_TOPICS.length)];
  return pair ? (isEnglish() ? pair[1] : pair[0]) : "";
}

export default function DailyTopicScreen() {
  const on = usePlay("dailyTopic");
  // 日付が変わったら、お題も変わる
  const now = useMinuteNow();
  const day = jstDay(Math.floor(now));
  const topic = topicOf(day);
  const { pop, skin, chipLine } = useSkin();
  const { colors } = useTheme();
  const write = () => {
    const tag = isEnglish() ? "#DailyTopic" : "#今日のお題"; // i18n-ignore
    router.push({ pathname: "/compose", params: { text: `${t("今日のお題：{topic}", { topic })}\n\n\n${tag}` } });
  };
  return (
    <ScreenFrame>
      <Window title={t("今日のお題")} onClose={goBack}>
        {!on ? (
          <PlayOff name={t("今日のお題")} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 18, gap: 16, maxWidth: 560, width: "100%", alignSelf: "center" }}>
            <View
              className="gap-[10px] rounded-[22px] bg-panel px-[18px] py-[20px]"
              style={pop ? { borderWidth: chipLine + 0.5, borderColor: skin.ink, boxShadow: `3px 3px 0 ${skin.shadowColors[0]}` } : { borderWidth: 1.5, borderColor: colors.line }}
            >
              <View className="flex-row items-center gap-[8px]">
                <Icon name="pencil" size={16} tone="accent" />
                <Txt tone="sub" className="text-[12.5px] font-bold">
                  {t("{day} のお題", { day })}
                </Txt>
              </View>
              <Txt round testID="daily-topic" className="text-[24px] font-bold leading-[32px]">
                {topic}
              </Txt>
            </View>
            <Button variant="primary" icon="edit" label={t("このお題で書く")} onPress={write} />
            <Txt tone="sub" className="text-[12px] leading-[18px]">
              {t("お題は日本時間の日付で決まり、だれが見ても同じです。毎日 0 時に変わります")}
            </Txt>
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
