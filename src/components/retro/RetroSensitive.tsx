// 閲覧注意（NIP-36 の content-warning）の投稿を隠す幕（Mac 版のレトロ表示）。モザイク柄の上に、昔の Windows のダイアログ
import { View } from "react-native";

import { SUNKEN } from "./bevel";
import { DotText, RetroButton, RetroWindow } from "./Retro";
import { gradient } from "@/lib/gradient";

const MOSAIC =
  "linear-gradient(45deg, rgba(122, 63, 143, 0.55) 25%, transparent 25%, transparent 75%, rgba(122, 63, 143, 0.55) 75%), " +
  "linear-gradient(45deg, rgba(255, 154, 98, 0.6) 25%, transparent 25%, transparent 75%, rgba(255, 154, 98, 0.6) 75%)";

export function RetroSensitive({ reason, onReveal, height = 200 }: { reason: string; onReveal: () => void; height?: number }) {
  return (
    <View
      style={{
        height,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#c8a0b4",
        ...gradient(MOSAIC),
        backgroundSize: "24px 24px",
        backgroundPosition: "0 0, 12px 12px",
        boxShadow: SUNKEN,
      } as object}
    >
      <RetroWindow title="閲覧注意" style={{ width: "88%", maxWidth: 240 }}>
        <View style={{ alignItems: "center", gap: 8, paddingHorizontal: 8, paddingTop: 10, paddingBottom: 8 }}>
          <DotText style={{ textAlign: "center" }}>{reason ? `「${reason}」として隠しています` : "この投稿は隠しています"}</DotText>
          <RetroButton label="表示する" a11y={`閲覧注意${reason ? `：${reason}` : ""}。表示する`} onPress={onReveal} style={{ paddingHorizontal: 18 }} />
        </View>
      </RetroWindow>
    </View>
  );
}
