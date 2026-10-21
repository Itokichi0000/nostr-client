import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { openSheet } from "@/components/overlay/ActionSheet";
import { ProfileView } from "@/components/ProfileView";
import { Window } from "@/components/Window";
import { displayName } from "@/lib/format";
import { SIGNER_LABEL, useAccount, useAccounts, useSignerMode, useSwitchAccount } from "@/nostr/account";

export default function MeScreen() {
  const me = useAccount((s) => s.pubkey);
  const signer = useSignerMode();
  const accounts = useAccounts();
  const switchAccount = useSwitchAccount();
  const profiles = useUserProfilesStore((s) => s.profiles);
  if (!me) return null;

  const openAccounts = () =>
    openSheet({
      title: "アカウントを切り替え",
      items: [
        ...accounts.map((a) => ({
          label: displayName(profiles.get(a.pubkey), a.pubkey),
          icon: a.pubkey === me ? ("check" as const) : ("user" as const),
          tone: a.pubkey === me ? ("accent" as const) : undefined,
          hint: `${SIGNER_LABEL[a.mode]}${a.pubkey === me ? "・使用中" : ""}`,
          onPress: () => {
            if (a.pubkey !== me) switchAccount(a.pubkey);
          },
        })),
        { label: "アカウントを追加", icon: "plus" as const, onPress: () => router.push("/account-add") },
      ],
    });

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
