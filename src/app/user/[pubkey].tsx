import { NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { Button } from "@/components/Button";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { ProfileView } from "@/components/ProfileView";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName, pubkeyFromInput } from "@/lib/format";
import { changeFollow } from "@/components/followAction";
import { useAccount, useCanSign } from "@/nostr/account";
import { mute, unmute, useMuteState } from "@/nostr/mute";
import { goBack } from "@/lib/nav";
import { openListSheet } from "@/components/listSheet";

export default function UserScreen() {
  const params = useLocalSearchParams<{ pubkey: string }>();
  const pubkey = pubkeyFromInput(params.pubkey ?? "") ?? "";
  const me = useAccount((s) => s.pubkey);
  const profile = useProfileValue(pubkey || undefined);
  const follows = useFollows();
  const contacts = useNDKSessionEvent(NDKKind.Contacts);
  const canSign = useCanSign();
  const { muted, listed } = useMuteState(pubkey);
  const [busy, setBusy] = useState(false);
  const name = pubkey ? displayName(profile, pubkey) : "unknown";
  const following = follows.has(pubkey);

  // ミュート一覧（ほかのアプリと共有）に入っている人を外すときは、一覧を書き換えることをことわる
  const toggleMute = (now: boolean, inList: boolean) => {
    if (!now) {
      mute(pubkey);
      toast("ミュートしました（この端末だけ）");
      return;
    }
    const run = () =>
      unmute(pubkey)
        .then(() => toast("ミュートを解除しました"))
        .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
    if (!inList) return void run();
    Alert.alert(`${name} のミュートを解除しますか？`, "ほかのアプリと共有しているミュート一覧（NIP-51）からも外します。", [
      { text: "やめる", style: "cancel" },
      { text: "解除する", onPress: run },
    ]);
  };
  const isMe = pubkey === me;

  const onFollow = async () => {
    setBusy(true);
    try {
      if (!(await changeFollow(contacts, pubkey, !following))) return;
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
      <Window title={name} onClose={goBack}>
        {pubkey ? (
          <ProfileView
            pubkey={pubkey}
            actions={
              isMe ? null : (
                <>
                  {/* 読み取り専用では押せない理由を知らせる（disabled にして黙らせない。見た目は薄いまま） */}
                  <Button
                    icon={following ? "check" : "user-plus"}
                    label={following ? "フォロー中" : "フォロー"}
                    variant={following ? "selected" : "outline"}
                    disabled={busy}
                    style={canSign ? undefined : { opacity: 0.45 }}
                    accessibilityHint={canSign ? undefined : "署名方式でログインすると使えます"}
                    onPress={canSign ? confirmFollow : explainReadonly}
                  />
                  <Button
                    icon="mail"
                    label="DM"
                    variant="accent"
                    style={canSign ? undefined : { opacity: 0.45 }}
                    accessibilityHint={canSign ? undefined : "署名方式でログインすると使えます"}
                    onPress={canSign ? () => router.push(`/dm/${pubkey}`) : explainReadonly}
                  />
                  <Button
                    icon="zap"
                    label="Zap"
                    style={canSign ? undefined : { opacity: 0.45 }}
                    accessibilityHint={canSign ? undefined : "署名方式でログインすると使えます"}
                    onPress={canSign ? () => router.push({ pathname: "/zap", params: { pubkey } }) : explainReadonly}
                  />
                  <Button
                    icon="users"
                    label="リスト"
                    style={canSign ? undefined : { opacity: 0.45 }}
                    accessibilityHint={canSign ? "この人を入れるリストを選ぶ" : "署名方式でログインすると使えます"}
                    onPress={canSign ? () => openListSheet(pubkey, name) : explainReadonly}
                  />
                  <Button icon="mute" label={muted ? "ミュート解除" : "ミュート"} onPress={() => toggleMute(muted, listed)} />
                </>
              )
            }
          />
        ) : null}
      </Window>
    </ScreenFrame>
  );
}
