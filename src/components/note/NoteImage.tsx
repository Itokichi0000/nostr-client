import { Image } from "expo-image";
import { useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { Icon } from "../icons/Icon";

import { Txt } from "../Txt";
import { useWindowInsets } from "@/hooks/useWindowInsets";
import { imageFade, markImageShown } from "@/lib/imageFade";
import { t } from "@/i18n";

/** 投稿内の画像。line の 2px 枠、chip の地。タップで全体表示 */
export function NoteImage({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const insets = useWindowInsets();
  const name = url.split("/").pop()?.split("?")[0] ?? "image";

  return (
    <>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={t("画像 {name}。タップで拡大", { name })}
        onPress={() => !failed && setOpen(true)}
        className="h-[180px] items-center justify-center rounded-[12px] bg-chip"
      >
        {failed ? (
          <Txt tone="sub" className="text-[12px]">
            [ {name} ]
          </Txt>
        ) : (
          <Image
            source={url}
            style={{ width: "100%", height: "100%" }}
            contentFit="cover"
            transition={imageFade(url)}
            recyclingKey={url}
            onLoad={() => markImageShown(url)}
            onError={() => setFailed(true)}
          />
        )}
      </Pressable>

      <Modal visible={open} transparent animationType="none" onRequestClose={() => setOpen(false)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("閉じる")}
          onPress={() => setOpen(false)}
          className="flex-1 bg-page"
          style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
        >
          <View className="h-[30px] flex-row items-center justify-between px-[14px]">
            <Txt tone="sub" className="flex-1 text-[12px]" numberOfLines={1}>
              {name}
            </Txt>
            <Icon name="close" size={20} tone="sub" />
          </View>
          <Image source={url} style={{ flex: 1 }} contentFit="contain" transition={0} />
        </Pressable>
      </Modal>
    </>
  );
}
