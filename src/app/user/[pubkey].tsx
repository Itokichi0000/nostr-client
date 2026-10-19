import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { useLocalSearchParams } from "expo-router";

import { Button } from "@/components/Button";
import { PathBar } from "@/components/PathBar";
import { ProfileView } from "@/components/ProfileView";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { displayName, pubkeyFromInput } from "@/lib/format";

export default function UserScreen() {
  const params = useLocalSearchParams<{ pubkey: string }>();
  const pubkey = pubkeyFromInput(params.pubkey ?? "") ?? "";
  const profile = useProfileValue(pubkey || undefined);
  const follows = useFollows();
  const name = pubkey ? displayName(profile, pubkey) : "unknown";

  return (
    <ScreenFrame>
      <PathBar path={["users", name]} back="戻る" />
      <Window title={`${name}.usr`} status={follows.has(pubkey) ? "■ following" : "■ user"}>
        {pubkey ? (
          <ProfileView
            pubkey={pubkey}
            actions={
              <>
                {/* フォローはフェーズ2（署名が必要）、DM はフェーズ3 */}
                <Button label={follows.has(pubkey) ? "フォロー中" : "フォロー"} disabled accessibilityHint="フェーズ2で使えるようになります" />
                <Button label="DM" disabled accessibilityHint="フェーズ3で使えるようになります" />
              </>
            }
          />
        ) : null}
      </Window>
    </ScreenFrame>
  );
}
