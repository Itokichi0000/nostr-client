// 半減期カウントダウン（遊び機能。初期オフ）：次の半減期までの残りのブロック数・目安の日数・いまの区間の進みぐあい。
// 入り口はメニューの「遊び場」（lib/play/screens.ts）と、パソコンの右の列のカード。オフのときは読み込まずに、オフだと知らせる
import { playSettingsParams } from "@/lib/play/features";
import { router } from "expo-router";
import { ScrollView } from "react-native";

import { EmptyState } from "@/components/Placeholders";
import { HalvingBody } from "@/components/scene/Halving";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { useChainWatch } from "@/lib/chain";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";

export default function HalvingScreen() {
  const on = usePlay("halving");
  // この画面が見えていて、オンのあいだだけ、ブロック高を読む
  useChainWatch("tip", on);
  return (
    <ScreenFrame>
      <Window title={t("半減期カウントダウン")} onClose={goBack}>
        {on ? (
          <ScrollView contentContainerStyle={{ padding: 18, maxWidth: 560, width: "100%", alignSelf: "center" }}>
            <HalvingBody />
          </ScrollView>
        ) : (
          <EmptyState
            title={t("半減期カウントダウンはオフになっています")}
            body={t("設定 →「遊び機能」でオンにすると、ここで見られます")}
            action={{ label: t("遊び機能の設定を開く"), icon: "gear", onPress: () => router.push({ pathname: "/settings", params: playSettingsParams("halving") }) }}
          />
        )}
      </Window>
    </ScreenFrame>
  );
}
