// ライブ配信の映像（NIP-53 の streaming・recording）。HLS（.m3u8）は expo-video で再生する（iPhone・Android は読める）。
// ブラウザが HLS を読めないとき（Chrome・Mac アプリ）は、黒い枠のままにせず、わけと「外で開く」を出す
import { Image } from "expo-image";
import { Platform, Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { VideoPlayer } from "@/components/note/VideoPlayer";
import { Txt } from "@/components/Txt";
import { openUrl } from "@/lib/openUrl";
import { isHlsUrl } from "@/nostr/liveChat";
import { t } from "@/i18n";

/** このブラウザで HLS を再生できるか（iPhone・Android はできる） */
export function canPlayHls(): boolean {
  if (Platform.OS !== "web") return true;
  try {
    return typeof document !== "undefined" && document.createElement("video").canPlayType("application/vnd.apple.mpegurl") !== "";
  } catch {
    return false;
  }
}

function Notice({ image, text, open, openLabel }: { image?: string; text: string; open?: string; openLabel: string }) {
  return (
    <View className="items-center justify-center overflow-hidden bg-black" style={{ aspectRatio: 16 / 9 }}>
      {image ? <Image source={image} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, opacity: 0.35 }} contentFit="cover" /> : null}
      <View className="items-center gap-[10px] px-[18px]">
        <Icon name="live" size={26} color="#ffffff" />
        <Txt className="text-center text-[13px] leading-[19px]" style={{ color: "#ffffff" }}>
          {text}
        </Txt>
        {open ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={openLabel}
            onPress={() => openUrl(open)}
            className="flex-row items-center gap-[6px] rounded-full bg-accent px-[14px] py-[8px]"
          >
            <Txt tone="panel" className="text-[13px] font-bold">
              {openLabel}
            </Txt>
            <Icon name="external" size={14} tone="panel" />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/**
 * url：再生する映像（ライブ中は streaming、終わったものは recording）。
 * outside：アプリの中で見られないときに開く先（zap.stream か、配信の URL）
 */
export function LivePlayer({ url, image, status, outside }: { url?: string; image?: string; status: "live" | "planned" | "ended"; outside: string }) {
  if (status === "planned") return <Notice image={image} text={t("配信はまだ始まっていません。始まると、ここで見られます")} open={outside} openLabel={t("外で開く")} />;
  if (!url) return <Notice image={image} text={status === "ended" ? t("配信は終わりました（録画はありません）") : t("配信の映像の場所が書かれていません")} open={outside} openLabel={t("外で開く")} />;
  // HLS でない URL（YouTube のページなど）は、アプリの中では再生できない
  if (!isHlsUrl(url) && !/\.(mp4|webm|mov|m4v)(\?|$)/i.test(url)) return <Notice image={image} text={t("この配信はアプリの中では見られません")} open={url} openLabel={t("配信を開く")} />;
  if (isHlsUrl(url) && !canPlayHls()) {
    return <Notice image={image} text={t("このブラウザは、この形式の配信（HLS）を再生できません。チャットはここで読めます")} open={outside} openLabel={t("外で開く")} />;
  }
  return (
    <View className="bg-black">
      <VideoPlayer
        url={url}
        aspect={16 / 9}
        autoStart
        fallback={<Notice image={image} text={t("配信の映像を再生できませんでした。チャットはここで読めます")} open={outside} openLabel={t("外で開く")} />}
      />
    </View>
  );
}
