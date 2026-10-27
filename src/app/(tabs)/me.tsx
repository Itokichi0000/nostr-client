import { router } from "expo-router";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { SignerBanner } from "@/components/account/SignerBanner";
import { useAccountSwitcher } from "@/components/account/switcher";
import { MenuHome } from "@/components/menu/MenuHome";
import { explainReadonly } from "@/components/note/noteMenu";
import { ProfileIconButton, ProfileView } from "@/components/ProfileView";
import { Window } from "@/components/Window";
import { useWide } from "@/hooks/useWide";
import { useAccount, useAccounts, useSignerMode } from "@/nostr/account";

/**
 * 下の「メニュー」タブ。スマホでは機能の一覧（プロフィールのカード・アカウント・分けた機能のマス目）。
 * パソコンの広い画面は左のメニューに機能が並んでいるので、ここは自分のプロフィールにする
 */
export default function MeScreen() {
  const me = useAccount((s) => s.pubkey);
  const { wide } = useWide();
  if (!me) return null;
  if (!wide)
    return (
      <View className="flex-1">
        <Window title="メニュー">
          <MenuHome pubkey={me} />
        </Window>
      </View>
    );
  return <WideProfile pubkey={me} />;
}

function WideProfile({ pubkey }: { pubkey: string }) {
  const signer = useSignerMode();
  const accounts = useAccounts();
  const openAccounts = useAccountSwitcher();
  return (
    <View className="flex-1">
      <Window title="マイページ">
        <SignerBanner />
        <ProfileView
          pubkey={pubkey}
          actions={
            <>
              <ProfileIconButton icon="gear" label="設定" onPress={() => router.push("/settings")} />
              <ProfileIconButton icon="switch" label={accounts.length > 1 ? `アカウントを切り替える（${accounts.length} アカウント）` : "アカウント"} onPress={openAccounts} />
              <Button size="sm" icon="edit" label="プロフィール編集" onPress={signer === "readonly" ? explainReadonly : () => router.push("/profile-edit")} />
            </>
          }
        />
      </Window>
    </View>
  );
}
