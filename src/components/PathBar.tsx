import { View } from "react-native";

import { Txt } from "./Txt";

type Props = {
  /** 現在地（例: home.feed） */
  path: string;
  /** 右側の表示（戻り先やリレー数） */
  right?: string;
};

/** メニューバーの下の現在地表示：~/nostr / home.feed */
export function PathBar({ path, right }: Props) {
  return (
    <View
      style={{
        height: 30,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 14,
      }}
    >
      <Txt size={12} color="dim" maxFontSizeMultiplier={1.2}>
        ~/nostr / <Txt size={12}>{path}</Txt>
      </Txt>
      {right ? (
        <Txt size={12} color="dim" maxFontSizeMultiplier={1.2}>
          {right}
        </Txt>
      ) : null}
    </View>
  );
}
