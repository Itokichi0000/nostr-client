// プロフィールの編集の上：本物のプロフィールと同じバナーとアイコン。押すと「写真を選ぶ・URL を入れる・外す」
import { Image } from "expo-image";
import { ActivityIndicator, Pressable, View } from "react-native";

import { Identicon } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { ProfileSky } from "@/components/ProfileView";
import { isHttpUrl } from "@/lib/openUrl";
import { useTheme } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

export const AVATAR = 96;

/** 写真の上の丸いカメラの印 */
function CameraBadge({ busy }: { busy: boolean }) {
  return (
    <View className="h-[34px] w-[34px] items-center justify-center rounded-full" style={{ backgroundColor: "rgba(20,12,30,0.55)" }}>
      {busy ? <ActivityIndicator size="small" color="#fff" /> : <Icon name="image-plus" size={17} color="#fff" />}
    </View>
  );
}

export function EditableAvatar({ pubkey, url, size = AVATAR, busy = false, onPress }: { pubkey: string; url: string; size?: number; busy?: boolean; onPress?: () => void }) {
  const { colors } = useTheme();
  const ok = isHttpUrl(url);
  const body = (
    <View className="items-center justify-center overflow-hidden rounded-full bg-chip" style={{ width: size, height: size, borderWidth: 4, borderColor: colors.panel }}>
      {ok ? <Image source={{ uri: url }} style={{ width: size, height: size }} contentFit="cover" /> : <Identicon pubkey={pubkey} size={size - 8} />}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t("アイコンを変える")} onPress={onPress} style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.97 : 1 }] })}>
      {body}
      <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
        <CameraBadge busy={busy} />
      </View>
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
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <CameraBadge busy={busy === "banner"} />
        </View>
      </Pressable>
      <View className="flex-row items-end px-[16px]" style={{ marginTop: -AVATAR / 2 }}>
        <EditableAvatar pubkey={pubkey} url={picture} busy={busy === "picture"} onPress={onAvatar} />
      </View>
    </View>
  );
}
