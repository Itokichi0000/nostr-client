import { normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useCallback, useMemo, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useConnectedRelays } from "@/hooks/useRelayCount";
import { DashedLine } from "../DashedLine";
import { Txt } from "../Txt";

export function Section({ no, title, children }: { no?: string; title: string; children: ReactNode }) {
  return (
    <>
      <View className="gap-[10px] px-[12px] py-[12px]">
        <View className="flex-row items-baseline gap-[8px]">
          {no ? (
            <Txt tone="braise" className="text-[11px]">
              {no}
            </Txt>
          ) : null}
          <Txt tone="encre" accessibilityRole="header" className="text-[15px]">
            {title}
          </Txt>
        </View>
        {children}
      </View>
      <DashedLine />
    </>
  );
}

export function Note({ children, tone = "dim" }: { children: ReactNode; tone?: "dim" | "braise" }) {
  return (
    <Txt tone={tone} className="text-[11px] leading-[18px]">
      {children}
    </Txt>
  );
}

/** リレーにつながっているか（URL の表記ゆれをそろえて比べる） */
export function useIsConnected(): (url: string) => boolean {
  const list = useConnectedRelays();
  const set = useMemo(() => new Set(list), [list]);
  return useCallback(
    (url: string) => {
      try {
        return set.has(normalizeRelayUrl(url));
      } catch {
        return false;
      }
    },
    [set],
  );
}

export function RelayRow({
  url,
  label,
  connected,
  onLabelPress,
  onRemove,
}: {
  url: string;
  label?: string;
  connected: boolean;
  onLabelPress?: () => void;
  onRemove?: () => void;
}) {
  return (
    <View className="flex-row items-center gap-[8px]">
      <Txt tone={connected ? "encre" : "dim"} className="text-[12px]" accessibilityLabel={connected ? "接続中" : "未接続"}>
        {connected ? "●" : "○"}
      </Txt>
      <Txt className="flex-1 text-[13px]" numberOfLines={1}>
        {url.replace(/^wss?:\/\//, "").replace(/\/$/, "")}
      </Txt>
      {label ? (
        <Txt
          tone={onLabelPress ? "encre" : "dim"}
          className="text-[11px]"
          onPress={onLabelPress}
          accessibilityRole={onLabelPress ? "button" : undefined}
          accessibilityHint={onLabelPress ? "押すと read / write / read+write を切り替えます" : undefined}
        >
          [{label}]
        </Txt>
      ) : null}
      {onRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${url} を外す`} hitSlop={10} onPress={onRemove}>
          <Txt tone="dim" className="text-[14px]">
            ×
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

export function isRelayUrl(s: string): boolean {
  return /^wss?:\/\/[^\s]+$/.test(s.trim());
}
