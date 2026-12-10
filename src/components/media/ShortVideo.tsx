// ショート動画の 1 本を、枠いっぱいに再生する（app/shorts.tsx）。見えている 1 本だけがこの部品を置く（ほかは表紙の絵）。
// くり返し再生し、押すと止める・続ける。ほかの画面を上に開いたら止める。動画の部品は expo-video（VideoPlayer.tsx と同じ読み込み方）
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { videoModule } from "@/components/note/VideoPlayer";
import { t } from "@/i18n";
import { useTorBlocks } from "@/nostr/tor/useTorRoute";

type VideoModule = NonNullable<ReturnType<typeof videoModule>>;

function Player({ url, mod, onError }: { url: string; mod: VideoModule; onError: () => void }) {
  const [paused, setPaused] = useState(false);
  const player = mod.useVideoPlayer(url, (p) => {
    p.loop = true;
    p.play();
  });
  // ほかの画面を上に開いたら止める（iPhone は前の画面を残すので、音が後ろで鳴り続ける）。戻ったら、止めていなければ続ける
  useFocusEffect(
    useCallback(() => {
      try {
        if (!paused) player.play();
      } catch {
        // 片づけ終わった player
      }
      return () => {
        try {
          player.pause();
        } catch {
          // 片づけ終わった player
        }
      };
    }, [player, paused]),
  );
  useEffect(() => {
    const sub = player.addListener("statusChange", ({ status }) => {
      if (status === "error") onError();
    });
    return () => sub.remove();
  }, [player, onError]);
  const toggle = () => {
    try {
      if (paused) player.play();
      else player.pause();
      setPaused(!paused);
    } catch {
      // 片づけ終わった player
    }
  };
  return (
    // 黒い地で枠いっぱいに置く（うしろの表紙の絵を隠す）。Web 版の動画の部品は、大きさを 100% と書かないと元の大きさのまま左上に出る
    <Pressable accessibilityRole="button" accessibilityLabel={paused ? t("動画を続ける") : t("動画を止める")} onPress={toggle} style={[StyleSheet.absoluteFill, { backgroundColor: "#000" }]}>
      <mod.VideoView player={player} style={{ width: "100%", height: "100%" }} contentFit="contain" nativeControls={false} />
      {paused ? (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]} pointerEvents="none">
          <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" }}>
            <Icon name="play" size={30} color="#ffffff" />
          </View>
        </View>
      ) : null}
    </Pressable>
  );
}

/** 再生する。動画の部品がないビルド・再生できないときは onError（呼ぶ側が「ブラウザで開く」を出す） */
export function ShortVideo({ url, onError }: { url: string; onError: () => void }) {
  const mod = videoModule();
  // Tor：iPhone の動画（AVPlayer）は Tor に通せない。Tor につながる前も読まない
  const torBlocked = useTorBlocks(url, "video");
  useEffect(() => {
    if (!mod) onError();
  }, [mod, onError]);
  if (torBlocked) {
    return (
      <View className="flex-1 items-center justify-center px-[24px]" testID="video-tor-blocked">
        <Txt className="text-center text-[13px] leading-[19px]" style={{ color: "#ffffff" }}>
          {t("Tor を使っているあいだは、動画を読み込みません")}
        </Txt>
      </View>
    );
  }
  if (!mod) return null;
  return <Player url={url} mod={mod} onError={onError} />;
}
