import { NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";

import { Button } from "@/components/Button";
import { PathBar } from "@/components/PathBar";
import { ProfileView } from "@/components/ProfileView";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { displayName, pubkeyFromInput } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { setFollow } from "@/nostr/actions";
import { useAccount, useCanSign } from "@/nostr/account";
import { goBack } from "@/lib/nav";

export default function UserScreen() {
  const params = useLocalSearchParams<{ pubkey: string }>();
  const pubkey = pubkeyFromInput(params.pubkey ?? "") ?? "";
  const me = useAccount((s) => s.pubkey);
  const profile = useProfileValue(pubkey || undefined);
  const follows = useFollows();
  const contacts = useNDKSessionEvent(NDKKind.Contacts);
  const canSign = useCanSign();
  const muted = usePrefs((s) => s.mutedPubkeys.includes(pubkey));
  const toggleMute = usePrefs((s) => s.toggleMutedPubkey);
  const [busy, setBusy] = useState(false);
  const name = pubkey ? displayName(profile, pubkey) : "unknown";
  const following = follows.has(pubkey);
  const isMe = pubkey === me;

  const onFollow = async () => {
    setBusy(true);
    try {
      await setFollow(contacts, pubkey, !following);
      feedback.sent();
    } catch (e) {
      feedback.error();
      Alert.alert("フォローを変更できませんでした", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const confirmFollow = () =>
    following
      ? Alert.alert(`${name} のフォローを外しますか？`, undefined, [
          { text: "やめる", style: "cancel" },
          { text: "外す", style: "destructive", onPress: onFollow },
        ])
      : onFollow();

  return (
    <ScreenFrame>
      <PathBar path={["users", name]} back="戻る" />
      <Window title={`${name}.usr`} onClose={goBack} status={following ? "■ following" : muted ? "■ muted" : "■ user"}>
        {pubkey ? (
          <ProfileView
            pubkey={pubkey}
            actions={
              isMe ? null : (
                <>
                  <Button
                    icon={following ? "check" : "user-plus"}
                    label={following ? "フォロー中" : "フォロー"}
                    variant={following ? "selected" : "outline"}
                    disabled={!canSign || busy}
                    accessibilityHint={canSign ? undefined : "署名方式でログインすると使えます"}
                    onPress={confirmFollow}
                  />
                  <Button
                    icon="mail"
                    label="DM"
                    variant="accent"
                    disabled={!canSign}
                    onPress={() => router.push(`/dm/${pubkey}`)}
                  />
                  <Button
                    icon="zap"
                    label="Zap"
                    disabled={!canSign}
                    onPress={() => router.push({ pathname: "/zap", params: { pubkey } })}
                  />
                  <Button icon="mute" label={muted ? "ミュート解除" : "ミュート"} onPress={() => toggleMute(pubkey)} />
                </>
              )
            }
          />
        ) : null}
      </Window>
    </ScreenFrame>
  );
}
