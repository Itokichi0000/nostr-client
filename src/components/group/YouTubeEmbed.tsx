import { View } from "react-native";
import { Button } from "@/components/Button";
import { Txt } from "@/components/Txt";
import { openUrl } from "@/lib/openUrl";
import type { YouTubeVideo } from "@/lib/youtube";
import { t } from "@/i18n";

// Native fallback: no new native module, no hidden external requests.
export function YouTubeEmbed({ video }: { video: YouTubeVideo }) {
  return (
    <View className="gap-[8px] rounded-[12px] border border-line bg-panel p-[12px]">
      <Txt className="text-[13px] font-bold">YouTube</Txt>
      <Txt tone="sub" className="text-[12px] leading-[18px]">
        {t("このアプリ版ではYouTubeを外部で開きます。全員の再生位置の同期にはまだ対応していません。")}
      </Txt>
      <Button label={t("YouTubeで開く")} icon="external" onPress={() => openUrl(video.url)} />
    </View>
  );
}
