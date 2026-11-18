import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { memo, useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { SeasonDeco, useSeasonFrame } from "@/components/scene2/SeasonFrame";
import { isMediaUrl } from "@/lib/mediaUrl";
import type { Token } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";

const TONES: Token[] = ["accent", "hot", "sub"];

/**
 * 公開鍵から作る 5×5 の左右対称のドット絵（画像を登録していない人や、画像が読めないとき用）。
 * 色はテーマのトークンから選ぶので、どのテーマでもなじむ
 */
function identicon(pubkey: string): { d: string; tone: Token } {
  const bits: boolean[] = [];
  for (let i = 0; i < 15; i++) bits.push(parseInt(pubkey[i] ?? "0", 16) % 2 === 0);
  let d = "";
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 3; x++) {
      if (!bits[y * 3 + x]) continue;
      d += `M${x} ${y}h1v1h-1z`;
      if (x < 2) d += `M${4 - x} ${y}h1v1h-1z`;
    }
  }
  const tone = TONES[parseInt(pubkey.slice(15, 17) || "0", 16) % TONES.length];
  return { d, tone };
}

export function Identicon({ pubkey, size, radius }: { pubkey: string; size: number; radius?: number }) {
  const { colors } = useTheme();
  const { d, tone } = useMemo(() => identicon(pubkey), [pubkey]);
  const pad = Math.round(size * 0.22);
  return (
    <View style={{ width: size, height: size, padding: pad, borderRadius: radius ?? size / 2, backgroundColor: colors.chip }}>
      <Svg width={size - pad * 2} height={size - pad * 2} viewBox="0 0 5 5">
        <Path d={d} fill={colors[tone]} />
      </Svg>
    </View>
  );
}

type Props = {
  pubkey: string;
  size?: number;
  /** 枠の色（既定 line） */
  border?: Token;
  /** 角の丸み（既定は丸。投稿のデザインの四角いアイコンに使う） */
  radius?: number;
};

/** 丸いアバター。画像がなければ公開鍵から作る模様 */
export const Avatar = memo(function Avatar({ pubkey, size = 22, border = "line", radius }: Props) {
  const { colors } = useTheme();
  const profile = useProfileValue(pubkey);
  // 他人が書いた URL。https だけ読む（isMediaUrl。http:// で家の中の機械を指す URL を、開いた人の端末に読ませない）
  const picture = isMediaUrl(profile?.picture) ? profile.picture : undefined;
  const [failed, setFailed] = useState<string | null>(null);
  const borderWidth = border === "line" ? 0 : size >= 40 ? 3 : 2;
  const inner = size - borderWidth * 2;
  // 遊び機能（初期オフ）：季節フレーム。付けるときだけ、飾りを重ねる箱で包む
  const season = useSeasonFrame(pubkey, size);

  const face = (
    <View
      accessible={false}
      style={{
        width: size,
        height: size,
        borderRadius: radius ?? size / 2,
        overflow: "hidden",
        borderWidth,
        borderColor: colors[border],
        backgroundColor: colors.chip,
      }}
    >
      {picture && failed !== picture ? (
        <Image
          source={picture}
          style={{ width: inner, height: inner, borderRadius: radius !== undefined ? Math.max(0, radius - borderWidth) : inner / 2 }}
          contentFit="cover"
          transition={0}
          recyclingKey={picture}
          // iPhone：アイコンの大きさで読み（数千画素のアイコンを元の大きさで展開しない）、
          // 小さくしたものをメモリに置いて、スクロールで行が出るたびにディスクから読み直さない
          enforceEarlyResizing
          cachePolicy="memory-disk"
          onError={() => setFailed(picture)}
        />
      ) : (
        <Identicon pubkey={pubkey} size={inner} radius={radius !== undefined ? Math.max(0, radius - borderWidth) : undefined} />
      )}
    </View>
  );
  if (!season) return face;
  return (
    <View style={{ width: size, height: size }}>
      {face}
      <SeasonDeco season={season} size={size} />
    </View>
  );
});
