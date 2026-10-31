// 設定 →「のろしくんと口調」：ゆるキャラ「のろしくん」を出すか、アプリの口調（ふつう・関西弁・武士・ギャル）
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { MASCOT_MOODS, NoroshiKun } from "@/components/mascot/Mascot";
import { SwitchFace } from "@/components/motion";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { APP_TONES } from "@/lib/tone";
import { Group, Note } from "./parts";

export function CharacterSettings() {
  const mascot = usePrefs((s) => s.mascot);
  const setMascot = usePrefs((s) => s.setMascot);
  const tone = usePrefs((s) => s.appTone);
  const setTone = usePrefs((s) => s.setAppTone);
  const current = APP_TONES.find((t) => t.id === tone) ?? APP_TONES[0];

  return (
    <Group title="のろしくんと口調" icon="smile">
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="のろしくんを出す"
        accessibilityHint="空の画面・読み込み中・エラーの画面に、けむりのゆるキャラが出ます"
        accessibilityState={{ checked: mascot }}
        aria-checked={mascot}
        onPress={() => {
          feedback.tap();
          setMascot(!mascot);
        }}
        className="min-h-[36px] flex-row items-center justify-between gap-[12px]"
      >
        <View className="flex-1 gap-[2px]">
          <Txt className="text-[15px]">のろしくんを出す</Txt>
          <Txt tone="sub" className="text-[12px] leading-[17px]">
            空の画面・読み込み中・エラーの画面に、けむりのゆるキャラが出ます
          </Txt>
        </View>
        <SwitchFace on={mascot} />
      </Pressable>
      {/* 表情の見本（横にすべらせる） */}
      <ScrollView
        horizontal
        scrollsToTop={false}
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, flexShrink: 0, opacity: mascot ? 1 : 0.4 }}
        contentContainerStyle={{ gap: 8 }}
        accessibilityLabel="のろしくんの表情"
      >
        {MASCOT_MOODS.map((m) => (
          <View key={m.id} className="items-center gap-[2px] rounded-[14px] bg-chip px-[6px] py-[6px]">
            <NoroshiKun mood={m.id} size={56} />
            <Txt tone="sub" className="text-[11px]">
              {m.label}
            </Txt>
          </View>
        ))}
      </ScrollView>

      <View className="gap-[6px] pt-[4px]">
        <Txt className="text-[15px]">アプリの口調</Txt>
        <View className="flex-row flex-wrap gap-[6px]">
          {APP_TONES.map((t) => (
            <Button
              key={t.id}
              size="sm"
              label={t.label}
              variant={tone === t.id ? "selected" : "outline"}
              accessibilityRole="radio"
              accessibilityLabel={`アプリの口調：${t.label}`}
              accessibilityState={{ checked: tone === t.id }}
              aria-checked={tone === t.id}
              onPress={() => {
                feedback.tap();
                setTone(t.id);
                // 選んだ口調で、知らせを 1 つ試しに出す
                toast("保存しました");
              }}
            />
          ))}
        </View>
        <Txt tone="sub" className="text-[12px] leading-[17px]">
          例：「送りました」→「{current.sample}」
        </Txt>
      </View>
      <Note>変わるのは、知らせ・空の画面・読み込み・エラーの文と、よく出るボタンだけです。投稿の文を変えるときは、投稿画面の「口調を変える」を使います。</Note>
    </Group>
  );
}
