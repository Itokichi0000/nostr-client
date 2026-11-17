// 穴に叫ぶ（遊び機能 shoutHole）：書いて「叫ぶ」と、文字が穴に吸い込まれて消えるだけの画面。
// どこにも送らない・保存しない（下書きにも残さない。入力欄の文はこの画面の state だけ）。リレーにも端末にも何も書かない。
// 動きは 1 回きり（React Native の Animated、useNativeDriver）。端末の「視差効果を減らす」がオンなら、ふっと消すだけ
import { useState } from "react";
import { Animated, Easing, Keyboard, ScrollView, TextInput, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { Button } from "@/components/Button";
import { PlayOff } from "@/components/collect/PlayOff";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { feedback, playSound } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { useTheme } from "@/theme/ThemeProvider";

/** 打てる長さ（叫びは短く） */
const MAX = 280;
const SUCK_MS = 1100;

export default function ShoutScreen() {
  const on = usePlay("shoutHole");
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const [text, setText] = useState("");
  // 吸い込まれている文（入力欄からは消してから動かす）
  const [flying, setFlying] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  const [progress] = useState(() => new Animated.Value(0));

  const shout = () => {
    const said = text.trim();
    if (!said || flying) return;
    Keyboard.dismiss();
    setText("");
    setFlying(said);
    progress.setValue(0);
    feedback.thud();
    Animated.timing(progress, { toValue: 1, duration: reduced ? 300 : SUCK_MS, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => {
      setFlying(null);
      setCount((n) => n + 1);
      playSound("puff");
    });
  };

  // 穴へ：小さく・回りながら・下へ・薄く
  const style = reduced
    ? { opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }
    : {
        opacity: progress.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 0.85, 0] }),
        transform: [
          { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 150] }) },
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.05] }) },
          { rotate: progress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "540deg"] }) },
        ],
      };

  return (
    <ScreenFrame>
      <Window title={t("穴に叫ぶ")} onClose={goBack}>
        {!on ? (
          <PlayOff name={t("穴に叫ぶ")} />
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ padding: 18, gap: 14, maxWidth: 560, width: "100%", alignSelf: "center" }}>
            <Txt tone="sub" className="text-[13px] leading-[19px]">
              {t("ここに書いたことは、どこにも送らず、保存もしません。叫ぶと穴に吸い込まれて消えます")}
            </Txt>
            <View className="min-h-[120px] rounded-[18px] bg-chip px-[14px] py-[12px]">
              <TextInput
                accessibilityLabel={t("叫ぶこと")}
                value={text}
                onChangeText={(v) => setText(v.slice(0, MAX))}
                placeholder={t("王様の耳はロバの耳…")}
                placeholderTextColor={colors.sub}
                multiline
                autoCorrect={false}
                spellCheck={false}
                underlineColorAndroid="transparent"
                style={{ minHeight: 96, color: colors.fg, fontSize: 16, padding: 0, textAlignVertical: "top", outlineWidth: 0, outlineStyle: "none" as never }}
              />
            </View>
            <Button variant="primary" icon="megaphone" label={t("叫ぶ")} disabled={!text.trim() || !!flying} onPress={shout} />
            {/* 穴と、吸い込まれていく文 */}
            <View className="items-center" style={{ height: 230 }} pointerEvents="none">
              {flying ? (
                <Animated.View testID="shout-flying" style={[{ position: "absolute", top: 0, maxWidth: "90%" }, style]}>
                  <Txt round className="text-center text-[18px] font-bold" numberOfLines={4}>
                    {flying}
                  </Txt>
                </Animated.View>
              ) : null}
              <View testID="shout-hole" style={{ position: "absolute", top: 160, width: 200, height: 56, borderRadius: 100, backgroundColor: "#0e0b14", borderWidth: 4, borderColor: "#5b4a3a" }} />
            </View>
            <Txt tone="sub" testID="shout-count" className="text-center text-[12px]">
              {count > 0 ? t("{n} 回 叫びました（何も残っていません）", { n: count }) : " "}
            </Txt>
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
