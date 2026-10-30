// 名刺のうら（10）と名刺の交換（11）。QR を押すと名刺が裏返り、その人の色の QR を出す。
// 自分の名刺のうらには「名刺を交換」の QR も出す（スマホのカメラで読むと Noroshi が開き、フォローと会った日を残せる）
import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { useEffect, useState, type ReactNode } from "react";
import { Animated, Platform, Pressable, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { feedback } from "@/lib/feedback";
import { displayName, npubOf, shortNpub } from "@/lib/format";
import { meetLink } from "@/lib/meetings";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar } from "../Avatar";
import { Button } from "../Button";
import { Icon } from "../icons/Icon";
import { toast } from "../overlay/Toast";
import { QrCode } from "../QrCode";
import { Txt } from "../Txt";

/**
 * おもてとうらを入れ替える。横に縮めて（裏返すように）入れ替え、また広げる。
 * 「視差効果を減らす」の人には動かさずに入れ替える
 */
export function FlipCard({ back, front, backFace }: { back: boolean; front: ReactNode; backFace: ReactNode }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(back);
  const [v] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (back === shown || reduced) return;
    const native = Platform.OS !== "web";
    Animated.timing(v, { toValue: 0, duration: 140, useNativeDriver: native }).start(() => {
      setShown(back);
      Animated.spring(v, { toValue: 1, useNativeDriver: native, speed: 18, bounciness: 6 }).start();
    });
  }, [back, shown, reduced, v]);
  // 動かさない人には、すぐ入れ替えて見せる
  const face = reduced ? back : shown;
  return <Animated.View style={{ transform: [{ scaleX: v }] }}>{face ? backFace : front}</Animated.View>;
}

/** 名刺のうら。mine なら「名刺を交換」の QR に切り替えられる */
export function CardBack({ pubkey, mine, onClose }: { pubkey: string; mine: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const npub = npubOf(pubkey);
  const [exchange, setExchange] = useState(mine);
  const value = exchange ? meetLink(npub) : `nostr:${npub}`;
  return (
    <View className="mx-[16px] mt-[14px] items-center gap-[10px] rounded-[28px] border border-line bg-panel px-[18px] pb-[16px] pt-[18px]" style={{ boxShadow: `0 14px 36px ${colors.accent}33` }}>
      <View className="w-full flex-row items-center">
        <Txt tone="sub" className="flex-1 text-[12px] font-bold">
          名刺のうら
        </Txt>
        <Pressable accessibilityRole="button" accessibilityLabel="名刺のおもてに戻す" hitSlop={8} onPress={onClose} className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip">
          <Icon name="repost" size={16} tone="fg" />
        </Pressable>
      </View>
      <Avatar pubkey={pubkey} size={56} />
      <Txt round className="text-[19px]" numberOfLines={1}>
        {name}
      </Txt>
      <View className="rounded-[20px] p-[10px]" style={{ backgroundColor: "#ffffff" }}>
        <QrCode value={value} size={200} colors={[colors.accent, colors.deep]} hole />
      </View>
      <Txt tone="sub" className="text-center text-[12px] leading-[18px]">
        {exchange ? "会った人に、スマホのカメラで読んでもらう。Noroshi が開き、フォローと会った日を残せます" : shortNpub(pubkey)}
      </Txt>
      {mine ? (
        <View className="w-full flex-row rounded-full bg-chip p-[3px]" accessibilityRole="tablist">
          {[
            { on: true, label: "名刺を交換" },
            { on: false, label: "ふつうの QR" },
          ].map((m) => {
            const selected = exchange === m.on;
            return (
              <Pressable
                key={m.label}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                aria-selected={selected}
                accessibilityLabel={m.label}
                onPress={() => {
                  feedback.tap();
                  setExchange(m.on);
                }}
                className={`flex-1 items-center rounded-full py-[7px] ${selected ? "bg-panel" : ""}`}
              >
                <Txt tone={selected ? "accent" : "sub"} className="text-[12.5px] font-bold">
                  {m.label}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <Button
        size="sm"
        icon="copy"
        label="npub をコピー"
        onPress={() => void Clipboard.setStringAsync(npub).then(() => toast("npub をコピーしました"))}
      />
    </View>
  );
}
