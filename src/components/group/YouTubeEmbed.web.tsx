import { createElement, useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/Button";
import { Txt } from "@/components/Txt";
import { openUrl } from "@/lib/openUrl";
import type { YouTubeVideo } from "@/lib/youtube";
import { t } from "@/i18n";

// Only a cross-origin iframe. No YouTube JS executes in Noroshi's key-holding page.
export function YouTubeEmbed({ video }: { video: YouTubeVideo }) {
  const [allowedUrl, setAllowedUrl] = useState<string | null>(null);
  const active = allowedUrl === video.embedUrl;
  return (
    <View className="gap-[8px] rounded-[12px] border border-line bg-panel p-[10px]" style={{ minWidth: 224, width: "100%" }}>
      <Txt className="text-[13px] font-bold">YouTube</Txt>
      {active ? createElement("iframe", {
        src: video.embedUrl,
        title: t("YouTube動画プレーヤー"),
        allow: "autoplay; encrypted-media; fullscreen; picture-in-picture",
        allowFullScreen: true,
        sandbox: "allow-scripts allow-same-origin allow-presentation",
        referrerPolicy: "strict-origin-when-cross-origin",
        style: { border: 0, width: "100%", height: 220, minHeight: 200 },
      }) : (
        <>
          <Txt tone="sub" className="text-[12px] leading-[18px]">
            {t("押すとYouTubeに接続します。再生は各自の操作で、他の人とは同期しません。")}
          </Txt>
          <Button label={t("この部屋で動画を表示")} icon="play" onPress={() => setAllowedUrl(video.embedUrl)} />
        </>
      )}
      {active ? <Button label={t("動画を閉じる")} icon="close" onPress={() => setAllowedUrl(null)} /> : null}
      <Button label={t("YouTubeで開く")} icon="external" onPress={() => openUrl(video.url)} />
      {active ? <Txt tone="sub" className="text-[11px]">{t("埋め込み不可・地域制限などで再生できない場合は、YouTubeで開いてください。")}</Txt> : null}
    </View>
  );
}
