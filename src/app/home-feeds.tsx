// ホームの上のフィードの並びを変える・出さないフィードを決める
import { ScrollView, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { arrangeChips, BASE_FEEDS, useAvailableFeeds } from "@/components/home/feedChips";
import { Icon } from "@/components/icons/Icon";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";

export default function HomeFeedsScreen() {
  const seen = useAvailableFeeds((s) => s.chips);
  // ホームをまだ開いていなくても、いつものフィードは並べる
  const available = [...BASE_FEEDS, ...seen.filter((c) => !BASE_FEEDS.some((b) => b.id === c.id))];
  const order = usePrefs((s) => s.feedOrder);
  const hidden = usePrefs((s) => s.hiddenFeeds);
  const setHomeFeeds = usePrefs((s) => s.setHomeFeeds);
  // 出さないものも含めて、いまの並びで
  const all = arrangeChips(available, order, []);
  const ids = all.map((c) => c.id);

  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j], next[i]];
    feedback.tap();
    setHomeFeeds(next, hidden);
  };
  const toggle = (id: string) => {
    feedback.tap();
    setHomeFeeds(ids, hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id]);
  };

  return (
    <ScreenFrame>
      <Window title="ホームの並び" onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 14, gap: 8 }}>
          <Txt tone="sub" className="pb-[4px] text-[12.5px] leading-[19px]">
            ホームの上に並ぶフィードの順番と、出すかどうかを決めます。「フォロー」はいつも出ます
          </Txt>
          {all.map((c, i) => {
            const shown = c.id === "follow" || !hidden.includes(c.id);
            return (
              <View key={c.id} className="flex-row items-center gap-[8px] rounded-[16px] border border-line bg-panel px-[12px] py-[8px]">
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: shown, disabled: c.id === "follow" }}
                  accessibilityLabel={`${c.label} をホームに出す`}
                  disabled={c.id === "follow"}
                  onPress={() => toggle(c.id)}
                  className={`h-[30px] w-[30px] items-center justify-center rounded-full ${shown ? "bg-accent" : "bg-chip"}`}
                >
                  <Icon name={shown ? "check" : "eye-off"} size={15} tone={shown ? "panel" : "sub"} />
                </Pressable>
                <Txt tone={shown ? "fg" : "sub"} className="flex-1 text-[15px]" numberOfLines={1}>
                  {c.label}
                </Txt>
                <Pressable accessibilityRole="button" accessibilityLabel={`${c.label} を上へ`} disabled={i === 0} onPress={() => move(i, -1)} hitSlop={6} className="p-[6px]" style={{ opacity: i === 0 ? 0.3 : 1 }}>
                  <Icon name="arrow-up" size={17} tone="sub" />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={`${c.label} を下へ`} disabled={i === all.length - 1} onPress={() => move(i, 1)} hitSlop={6} className="p-[6px]" style={{ opacity: i === all.length - 1 ? 0.3 : 1 }}>
                  <View style={{ transform: [{ rotate: "180deg" }] }}>
                    <Icon name="arrow-up" size={17} tone="sub" />
                  </View>
                </Pressable>
              </View>
            );
          })}
          <Button label="はじめの並びに戻す" icon="repost" onPress={() => setHomeFeeds([], [])} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
