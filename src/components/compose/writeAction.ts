// 下書き・予約の空の画面の「投稿を書く」ボタン。
// どちらの画面も投稿画面から開かれることがある（iPhone ではシートの上）。そのときに投稿画面をもう 1 枚重ねないよう、
// 1 つ前が投稿画面なら戻るだけにする
import { router, useNavigation } from "expo-router";

import type { IconName } from "@/components/icons/Icon";
import { t } from "@/i18n";

type Routes = { index?: number; routes?: { name?: string }[] };

export function useWriteAction(): { label: string; icon: IconName; onPress: () => void } {
  const navigation = useNavigation();
  return {
    label: t("投稿を書く"),
    icon: "flame",
    onPress: () => {
      let fromCompose = false;
      try {
        const state = navigation.getState() as Routes | undefined;
        const at = state?.index ?? (state?.routes?.length ?? 0) - 1;
        fromCompose = at > 0 && state?.routes?.[at - 1]?.name === "compose";
      } catch {
        fromCompose = false;
      }
      if (fromCompose && router.canGoBack()) router.back();
      else router.push("/compose");
    },
  };
}
