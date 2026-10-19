import { View } from "react-native";

import { Heading, Txt } from "./Txt";

type Props = {
  heading: string;
  caption: string;
  /** どのフェーズで作るか */
  note: string;
};

/** まだ中身のない画面 */
export function Placeholder({ heading, caption, note }: Props) {
  return (
    <View style={{ padding: 12, gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
        <Heading>{heading}</Heading>
        <Txt size={12} color="dim" style={{ paddingBottom: 4 }}>
          {caption}
        </Txt>
      </View>
      <Txt size={12} color="dim" style={{ lineHeight: 20 }}>
        {note}
      </Txt>
    </View>
  );
}
