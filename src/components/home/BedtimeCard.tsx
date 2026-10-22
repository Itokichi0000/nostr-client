// 夜の焚き火モードで日付が変わったら、ホームで「そろそろ休みませんか」と声をかける。
// おやすみの合図（NIP-38）を朝 7 時まで上げられる。閉じたら、その夜はもう出さない
import { useState } from "react";
import { Pressable, View } from "react-native";

import { useNow } from "@/lib/clock";
import { kv } from "@/lib/kv";
import { useNight } from "@/lib/night";
import { useCanSign } from "@/nostr/account";
import { setStatus } from "@/nostr/status";
import { Button } from "../Button";
import { Icon } from "../icons/Icon";
import { runAction } from "../note/noteMenu";
import { Txt } from "../Txt";

const WAKE_HOUR = 7;
const key = (me: string, now: Date) => `sats-os-nostr.bedtime.${me}.${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

export function BedtimeCard({ me }: { me: string | null }) {
  const now = new Date(useNow() * 1000);
  const night = useNight();
  const canSign = useCanSign();
  const [closed, setClosed] = useState(() => (me ? kv.getItem(key(me, now)) === "1" : true));
  const h = now.getHours();
  if (!me || !night || closed || h >= WAKE_HOUR - 2) return null;
  const close = () => {
    kv.setItem(key(me, now), "1");
    setClosed(true);
  };
  // 朝 7 時までの時間
  const wake = new Date(now);
  wake.setHours(WAKE_HOUR, 0, 0, 0);
  const hours = Math.max(0.5, (wake.getTime() - now.getTime()) / 3_600_000);
  return (
    <View className="mx-[12px] mb-[12px] gap-[10px] rounded-[20px] rounded-tl-[6px] border border-line bg-chip px-[14px] py-[12px]">
      <View className="flex-row items-start gap-[10px]">
        <Icon name="moon" size={20} tone="accent" />
        <View className="flex-1 gap-[3px]">
          <Txt round className="text-[14.5px]">
            もう {h} 時すぎ
          </Txt>
          <Txt tone="sub" className="text-[12.5px] leading-[19px]">
            のろしの番はリレーにまかせて、そろそろ休みませんか。焚き火は朝まで灯しておきます
          </Txt>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="今夜はもう出さない" hitSlop={8} onPress={close}>
          <Icon name="close" size={15} tone="sub" />
        </Pressable>
      </View>
      {canSign ? (
        <Button
          size="sm"
          icon="moon"
          variant="accent"
          label={`おやすみの合図を上げる（${WAKE_HOUR} 時まで）`}
          style={{ alignSelf: "flex-start" }}
          onPress={() => {
            close();
            runAction(() => setStatus(me, "😴 おやすみ中", hours), "おやすみの合図を上げました");
          }}
        />
      ) : null}
    </View>
  );
}
