// 水槽モード（modeAquarium）：このフィードの新しい投稿を、泳ぐ魚に（書いた人ごとの色。personColor）。魚は 12 匹まで。
// 押すと泡が出て、その投稿のスレッドが開く。泳ぐ動きは Swim（iPhone・Android は React Native の Animated、Web は CSS）で、
// 画面が見えていない・アプリが裏・「視差効果を減らす」のあいだは止める。水の色は絵の色（着せ替えの色にしない）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo, useState } from "react";
import { Pressable, View, type LayoutChangeEvent } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { FxOnce } from "@/components/Flair";
import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { personColor } from "@/theme/postLook";
import { registerViewMode, type ViewModeProps } from "../registry";
import { modeText, openThread, useModeNotes, useName } from "../modeFeed";
import { useLiveFeed, useScreenLive } from "../modes2Feed";
import { fishSwim } from "../modes2Math";
import { firstLine } from "../modesMath";
import { Swim } from "./Swim";

const MAX_FISH = 12;
const FISH_W = 60;
const WATER = "#0f4c6b";
const SAND = "#d9bf86";
const LABEL = "#e6f6ff";

function FishBody({ color }: { color: string }) {
  return (
    <View style={{ width: FISH_W, height: 30, flexDirection: "row", alignItems: "center" }}>
      {/* 尾びれ（左）と体・目（右を向いている） */}
      <View style={{ width: 16, height: 16, backgroundColor: color, transform: [{ rotate: "45deg" }], marginRight: -9, opacity: 0.85 }} />
      <View style={{ width: 44, height: 26, borderRadius: 13, backgroundColor: color, justifyContent: "center" }}>
        <View style={{ position: "absolute", right: 9, top: 7, width: 6, height: 6, borderRadius: 3, backgroundColor: "#ffffff" }} />
        <View style={{ position: "absolute", right: 10, top: 8, width: 3, height: 3, borderRadius: 2, backgroundColor: "#1b1b1b" }} />
      </View>
    </View>
  );
}

const Fish = memo(function Fish({ event, index, count, width, height, paused }: { event: NDKEvent; index: number; count: number; width: number; height: number; paused: boolean }) {
  const name = useName(event.pubkey);
  const [bubbles, setBubbles] = useState(0);
  const [bubbling, setBubbling] = useState(false);
  const { depth, seconds } = fishSwim(event.pubkey, index, count);
  const color = personColor(event.pubkey);
  const open = () => {
    feedback.tap();
    setBubbles((n) => n + 1);
    setBubbling(true);
    setTimeout(() => openThread(event.id), 260);
  };
  return (
    <View style={{ position: "absolute", left: 6, top: 10 + depth * Math.max(60, height - 130) }}>
      <Swim
        distance={width - FISH_W - 12}
        seconds={seconds}
        delayMs={index * 180}
        paused={paused}
        fish={
          <Pressable
            testID="mode-aquarium-fish"
            accessibilityRole="link"
            accessibilityLabel={t("{name} の魚：{text}。押すと投稿へ", { name, text: firstLine(modeText(event), 40) })}
            onPress={open}
            hitSlop={8}
          >
            <FishBody color={color} />
          </Pressable>
        }
        label={
          <View style={{ alignItems: "center" }}>
            <Txt numberOfLines={1} style={{ color: LABEL, maxWidth: 96, textAlign: "center" }} className="text-[10px]">
              {name}
            </Txt>
            {bubbling ? (
              <FxOnce key={bubbles} kind="float" onDone={() => setBubbling(false)} style={{ position: "absolute", top: -48 }}>
                <Txt testID="mode-aquarium-bubbles" className="text-[18px]">
                  {"°o°"}
                </Txt>
              </FxOnce>
            ) : null}
          </View>
        }
      />
    </View>
  );
});

function AquariumMode({ feed }: ViewModeProps) {
  const live = useScreenLive();
  // 新着をそのまま入れる（タイムラインが止めていった feed を、見えているあいだ動かす）
  useLiveFeed(feed);
  const reduced = useReducedMotion();
  const { shown } = useModeNotes(feed, { step: MAX_FISH });
  const fish = shown.slice(0, MAX_FISH);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width !== size.w || height !== size.h) setSize({ w: width, h: height });
  };
  return (
    <View testID="mode-aquarium" style={{ flex: 1, backgroundColor: WATER, overflow: "hidden" }} onLayout={onLayout}>
      <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 96, backgroundColor: SAND, opacity: 0.9 }} />
      {size.w > 0 ? fish.map((e, i) => <Fish key={e.id} event={e} index={i} count={fish.length} width={size.w} height={size.h} paused={!live || reduced} />) : null}
      {fish.length === 0 ? (
        <View className="mx-[16px] rounded-[12px] bg-panel" style={{ position: "absolute", left: 0, right: 0, top: 40 }}>
          {feed.eose ? <EmptyState title={t("まだ魚がいません")} body={t("フォローの人が投稿すると、魚になって泳ぎます")} /> : <Loading />}
        </View>
      ) : null}
      <Txt style={{ color: LABEL, position: "absolute", left: 12, bottom: 100, opacity: 0.8 }} className="text-[11px]">
        {t("魚を押すと、その投稿が開きます")}
      </Txt>
    </View>
  );
}

registerViewMode({ id: "aquarium", label: "水槽モード", icon: "smile", play: "modeAquarium", Component: AquariumMode }); // i18n-ignore
