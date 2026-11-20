// 1 対 1 の DM の会話のいちばん下に出す「入力中…」の吹き出し（点が動く）。
// 置き場（receipts.ts の useTypingNow）を読むのはこの小さな部品だけ（会話の一覧ごと描き直さない。10-79 章）。
// 着せ替え：ポップは白い地に太い線とずらした影、シンプルは相手の吹き出しと同じ淡い地
import { View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { SoftPresence } from "@/components/SoftPresence";
import { useTypingNow } from "@/nostr/dm/receipts";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

import { TypingDots } from "./TypingDots";

export function TypingBubble({ peer }: { peer: string }) {
  const typing = useTypingNow(peer);
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  return (
    <SoftPresence visible={typing} kind="rise">
      <View
        testID="dm-typing"
        accessibilityRole="text"
        accessibilityLabel={t("相手が入力中です")}
        accessibilityLiveRegion="polite"
        style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, marginTop: 8, alignSelf: "flex-start" }}
      >
        <Avatar pubkey={peer} size={28} />
        <View
          style={
            pop
              ? { backgroundColor: colors.panel, borderWidth: chipLine, borderColor: skin.ink, boxShadow: `2px 2px 0 ${skin.ink}`, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, marginRight: 2, marginBottom: 2 }
              : { backgroundColor: colors.chip, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 }
          }
        >
          <TypingDots color={pop ? skin.ink : colors.sub} />
        </View>
      </View>
    </SoftPresence>
  );
}
