import { Image } from "expo-image";
import { useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Txt } from "../Txt";

/** 投稿内の画像。line の 2px 枠、grid の地。タップで全体表示 */
export function NoteImage({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const insets = useSafeAreaInsets();
  const name = url.split("/").pop()?.split("?")[0] ?? "image";

  return (
    <>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={`画像 ${name}。タップで拡大`}
        onPress={() => !failed && setOpen(true)}
        className="h-[180px] items-center justify-center border-2 border-line bg-grid"
      >
        {failed ? (
          <Txt tone="dim" className="text-[12px]">
            [ {name} ]
          </Txt>
        ) : (
          <Image
            source={url}
            style={{ width: "100%", height: "100%" }}
            contentFit="cover"
            transition={0}
            recyclingKey={url}
            onError={() => setFailed(true)}
          />
        )}
      </Pressable>

      <Modal visible={open} transparent animationType="none" onRequestClose={() => setOpen(false)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="閉じる"
          onPress={() => setOpen(false)}
          className="flex-1 bg-bg-lo"
          style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
        >
          <View className="h-[30px] flex-row items-center justify-between px-[14px]">
            <Txt tone="dim" className="flex-1 text-[12px]" numberOfLines={1}>
              {name}
            </Txt>
            <Txt tone="dim" className="text-[12px]">
              ESC — 閉じる
            </Txt>
          </View>
          <Image source={url} style={{ flex: 1 }} contentFit="contain" transition={0} />
        </Pressable>
      </Modal>
    </>
  );
}
