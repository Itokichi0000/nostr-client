import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Txt } from "./Txt";

type Props = {
  /** 現在地。最後の要素だけ creme で強調する（例: ["dm.enc", "hodler_mika"]） */
  path: string[];
  /** 右側の表示（例: 3 relays） */
  right?: string;
  /** 戻り先の名前（例: Feed、一覧）。指定すると右側が「ESC — 名前」の戻るボタンになる */
  back?: string;
};

/** ~/nostr / home.feed のような現在地バー */
export function PathBar({ path, right, back }: Props) {
  const head = path.slice(0, -1);
  const last = path[path.length - 1];

  return (
    <View className="h-[30px] flex-row items-center justify-between px-[14px]">
      <Txt tone="dim" className="flex-1 text-[12px]" numberOfLines={1}>
        {["~/nostr", ...head].join(" / ")} / <Txt className="text-[12px]">{last}</Txt>
      </Txt>
      {back ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${back}に戻る`}
          hitSlop={10}
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        >
          <Txt tone="dim" className="text-[12px]">
            ESC — {back}
          </Txt>
        </Pressable>
      ) : right ? (
        <Txt tone="dim" className="text-[12px]">
          {right}
        </Txt>
      ) : null}
    </View>
  );
}
