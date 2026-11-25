import { countRender } from "@/nostr/diagnostics";
import { View } from "react-native";

import { MenuHome } from "@/components/menu/MenuHome";
import { Window } from "@/components/Window";
import { useAccount } from "@/nostr/account";
import { t } from "@/i18n";

/**
 * 下の「メニュー」タブ：機能の一覧（自分のもの・見つける・集まる…）。
 * 自分のプロフィール・編集・QR コード・設定は「マイページ」タブ（profile.tsx）にある
 */
export default function MeScreen() {
  countRender("MeScreen");
  const me = useAccount((s) => s.pubkey);
  if (!me) return null;
  return (
    <View className="flex-1">
      <Window title={t("メニュー")}>
        <MenuHome pubkey={me} />
      </Window>
    </View>
  );
}
