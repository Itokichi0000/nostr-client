// プロフィールの編集の上：本物のプロフィールと同じバナーとアイコン。押すと「写真を選ぶ・URL を入れる・外す」
import { Image } from "expo-image";
import { ActivityIndicator, Pressable, View } from "react-native";

import { Identicon } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { MOTION } from "@/components/motionTokens";
import { SquishView, useSquish } from "@/components/pressFx";
import { ProfileSky } from "@/components/ProfileView";
import { isHttpUrl } from "@/lib/openUrl";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

export const AVATAR = 96;

/** 写真の上の丸いカメラの印（写真の上なので白。edge を渡すと、まわりにその色のふち） */
function CameraBadge({ busy, size = 34, edge }: { busy: boolean; size?: number; edge?: string }) {
  return (
    <View
      className="items-center justify-center rounded-full"
      style={{ height: size, width: size, backgroundColor: edge ? "rgba(20,12,30,0.78)" : "rgba(20,12,30,0.55)", borderWidth: edge ? 2 : 0, borderColor: edge }}
    >
      {busy ? <ActivityIndicator size="small" color="#fff" /> : <Icon name="image-plus" size={Math.round(size / 2)} color="#fff" />}
    </View>
  );
}

export function EditableAvatar({ pubkey, url, size = AVATAR, busy = false, onPress }: { pubkey: string; url: string; size?: number; busy?: boolean; onPress?: () => void }) {
  const { colors } = useTheme();
  // 押すと沈み、離すとばねで戻る（押せる範囲は沈まない）
  const squish = useSquish(MOTION.press);
  const ok = isHttpUrl(url);
  const body = (
    <View className="items-center justify-center overflow-hidden rounded-full bg-chip" style={{ width: size, height: size, borderWidth: 4, borderColor: colors.panel }}>
      {ok ? <Image source={{ uri: url }} style={{ width: size, height: size }} contentFit="cover" /> : <Identicon pubkey={pubkey} size={size - 8} />}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t("アイコンを変える")} onPress={onPress} onPressIn={squish.onPressIn} onPressOut={squish.onPressOut}>
      <SquishView style={squish.style}>
        {body}
        {/* 印は右下に（まん中に置くと顔を隠す） */}
        <View pointerEvents="none" className="absolute bottom-0 right-0">
          <CameraBadge busy={busy} size={30} edge={colors.panel} />
        </View>
      </SquishView>
    </Pressable>
  );
}

export function EditHeader({
  pubkey,
  picture,
  banner,
  busy,
  onAvatar,
  onBanner,
}: {
  pubkey: string;
  picture: string;
  banner: string;
  busy: "picture" | "banner" | null;
  onAvatar: () => void;
  onBanner: () => void;
}) {
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityLabel={t("バナーを変える")} onPress={onBanner}>
        <View pointerEvents="none">
          <ProfileSky banner={isHttpUrl(banner) ? banner : undefined} weekly={6} onPress={() => {}} />
        </View>
        {/* 印は右上に（まん中に置くと絵を隠す） */}
        <View pointerEvents="none" className="absolute right-[12px] top-[12px]">
          <CameraBadge busy={busy === "banner"} />
        </View>
      </Pressable>
      <View className="flex-row items-end px-[16px]" style={{ marginTop: -AVATAR / 2 }}>
        <EditableAvatar pubkey={pubkey} url={picture} busy={busy === "picture"} onPress={onAvatar} />
      </View>
    </View>
  );
}
