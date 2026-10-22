import { router } from "expo-router";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { useAccountSwitcher } from "@/components/account/switcher";
import { ProfileView } from "@/components/ProfileView";
import { Window } from "@/components/Window";
import { useAccount, useAccounts, useSignerMode } from "@/nostr/account";

export default function MeScreen() {
  const me = useAccount((s) => s.pubkey);
  const signer = useSignerMode();
  const accounts = useAccounts();
  const openAccounts = useAccountSwitcher();
  if (!me) return null;

  return (
    <View className="flex-1">
      <Window title="マイページ">
        <ProfileView
          pubkey={me}
          actions={
            <>
              <Button icon="gear" label="設定" variant="accent" onPress={() => router.push("/settings")} />
              {signer !== "readonly" ? (
                <>
                  <Button icon="edit" label="編集" onPress={() => router.push("/profile-edit")} />
                  <Button icon="bookmark" label="ブックマーク" onPress={() => router.push("/bookmarks")} />
                </>
              ) : null}
              <Button icon="users" label="星座" onPress={() => router.push("/constellation")} />
              <Button
                icon="switch"
                label={accounts.length > 1 ? `${accounts.length} アカウント` : "アカウント"}
                onPress={openAccounts}
              />
            </>
          }
        />
      </Window>
    </View>
  );
}
