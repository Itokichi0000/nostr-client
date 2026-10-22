// 「もっと前の DM を読む」。購読は新しい封筒を 500 件までしか読まないので、それより前はここから遡って読む
import { ActivityIndicator, Pressable, View } from "react-native";

import { Txt } from "@/components/Txt";
import { useTheme } from "@/theme/ThemeProvider";
import { useCanSign } from "@/nostr/account";
import { loadOlderDms, useDmStore } from "@/nostr/dm/store";

export function LoadOlderDms({ compact = false }: { compact?: boolean }) {
  const { colors } = useTheme();
  const canSign = useCanSign();
  const older = useDmStore((s) => s.older);
  const ready = useDmStore((s) => s.ready);
  const hasAny = useDmStore((s) => Object.keys(s.byPeer).length > 0);
  if (!canSign || !ready || !hasAny || older === "done") return null;
  return (
    <View className={`items-center ${compact ? "pb-[6px] pt-[2px]" : "py-[14px]"}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="もっと前の DM を読む"
        disabled={older === "loading"}
        onPress={() => void loadOlderDms()}
        hitSlop={6}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        className="flex-row items-center gap-[8px] rounded-full bg-chip px-[14px] py-[7px]"
      >
        {older === "loading" ? <ActivityIndicator size="small" color={colors.accent} /> : null}
        <Txt tone="sub" className="text-[12.5px] font-bold">
          {older === "loading" ? "前の DM を読んでいます…" : "もっと前の DM を読む"}
        </Txt>
      </Pressable>
    </View>
  );
}
