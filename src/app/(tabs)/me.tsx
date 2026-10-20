import { router } from "expo-router";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { PathBar } from "@/components/PathBar";
import { ProfileView } from "@/components/ProfileView";
import { Window } from "@/components/Window";
import { SIGNER_LABEL, useAccount, useSignerMode } from "@/nostr/account";

export default function MeScreen() {
  const me = useAccount((s) => s.pubkey);
  const signer = useSignerMode();
  const mode = SIGNER_LABEL[signer];
  if (!me) return null;

  return (
    <View className="flex-1">
      <PathBar path={["me.usr"]} right={mode} />
      <Window title="me.usr" status={`■ ${mode}`}>
        <ProfileView
          pubkey={me}
          actions={
            <>
              <Button label="settings.cfg" variant="accent" onPress={() => router.push("/settings")} />
              {signer !== "readonly" ? (
                <>
                  <Button icon="edit" label="編集" onPress={() => router.push("/profile-edit")} />
                  <Button icon="bookmark" label="ブックマーク" onPress={() => router.push("/bookmarks")} />
                </>
              ) : null}
            </>
          }
        />
      </Window>
    </View>
  );
}
