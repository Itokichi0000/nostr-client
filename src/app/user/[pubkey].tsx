import { NDKKind, nip19 } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { Button } from "@/components/Button";
import { openSheet } from "@/components/overlay/ActionSheet";
import { explainReadonly, openMuteMenu } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { ProfileIconButton, ProfileView } from "@/components/ProfileView";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName, pubkeyFromInput } from "@/lib/format";
import { changeFollow } from "@/components/followAction";
import { useAccount, useCanSign } from "@/nostr/account";
import { leaveFootprint } from "@/nostr/footprints";
import { unmute, useMuteState } from "@/nostr/mute";
import { goBack } from "@/lib/nav";
import { shareText } from "@/lib/share";
import { usePrefs } from "@/lib/prefs";
import { openPersonNote } from "@/lib/personNotes";
import { rememberProfileView } from "@/lib/searchHistory";

export default function UserScreen() {
  const params = useLocalSearchParams<{ pubkey: string }>();
  const pubkey = pubkeyFromInput(params.pubkey ?? "") ?? "";
  const me = useAccount((s) => s.pubkey);
  const profile = useProfileValue(pubkey || undefined);
  const follows = useFollows();
  const contacts = useNDKSessionEvent(NDKKind.Contacts);
  const canSign = useCanSign();
  const { muted, listed } = useMuteState(pubkey);
  const postAlert = usePrefs((s) => s.postAlerts.includes(pubkey));
  const hidingReposts = usePrefs((s) => s.hideRepostsOf.includes(pubkey));
  const [busy, setBusy] = useState(false);
  const name = pubkey ? displayName(profile, pubkey) : "unknown";
  const following = follows.has(pubkey);
  // さがすの画面の「最近見た人」に残す（この端末だけ）
  useEffect(() => {
    if (pubkey && pubkey !== me) rememberProfileView(pubkey);
  }, [pubkey, me]);
  // しばらく見ていたら、相手にだけ足あとを残す（通りすがりにすぐ閉じたものは残さない）
  useEffect(() => {
    if (!pubkey || pubkey === me) return;
    const t = setTimeout(() => leaveFootprint(pubkey), 3000);
    return () => clearTimeout(t);
  }, [pubkey, me]);

  // ミュート一覧（ほかのアプリと共有）に入っている人を外すときは、一覧を書き換えることをことわる
  const toggleMute = (now: boolean, inList: boolean) => {
    if (!now) return openMuteMenu(pubkey, name);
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
      // 押した瞬間に手ごたえを返す（届くのを待たない。届かなかったら「ブブッ」）
      feedback.pop(!following);
      if (!(await changeFollow(contacts, pubkey, !following))) return;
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
              isMe ? (
                <>
                  <Button size="sm" icon="edit" label="編集" onPress={canSign ? () => router.push("/profile-edit") : explainReadonly} />
                  <ProfileIconButton icon="share" label="プロフィールを共有" onPress={() => void shareText(`https://njump.me/${nip19.npubEncode(pubkey)}`)} />
                </>
              ) : (
                <>
                  {/* 読み取り専用では押せない理由を知らせる（disabled にして黙らせない。見た目は薄いまま） */}
                  <ProfileIconButton
                    icon="mail"
                    label="DM"
                    tone="soft"
                    dim={!canSign}
                    hint={canSign ? undefined : "署名方式でログインすると使えます"}
                    onPress={canSign ? () => router.push(`/dm/${pubkey}`) : explainReadonly}
                  />
                  <ProfileIconButton
                    icon="zap"
                    label="Zap"
                    dim={!canSign}
                    hint={canSign ? undefined : "署名方式でログインすると使えます"}
                    onPress={canSign ? () => router.push({ pathname: "/zap", params: { pubkey } }) : explainReadonly}
                  />
                  {/* あまり使わない操作は「⋯」にまとめる */}
                  <ProfileIconButton
                    icon="more"
                    label="そのほかの操作（投稿の通知・さがす・メモ・リポストの非表示・ミュート・DM で紹介・共有・QR コード）"
                    onPress={() =>
                      openSheet({
                        title: name,
                        items: [
                          {
                            label: postAlert ? "投稿の通知を止める" : "投稿したら知らせる",
                            icon: "bell",
                            hint: postAlert ? undefined : "この人が投稿すると「通知」に出ます（X・Instagram のベル）",
                            onPress: () => {
                              usePrefs.getState().setPostAlert(pubkey, !postAlert);
                              toast(postAlert ? "投稿の通知を止めました" : `${name} が投稿したら知らせます`);
                            },
                          },
                          {
                            label: "この人の投稿をさがす",
                            icon: "search",
                            hint: "言葉を入れて、この人の投稿の中だけをさがします",
                            onPress: () => router.push({ pathname: "/search", params: { author: pubkey } }),
                          },
                          {
                            label: "メモを書く（自分だけ）",
                            icon: "edit",
                            hint: "どこで知り合ったかなど。この端末の中だけに残り、相手には見えません",
                            onPress: () => openPersonNote(pubkey),
                          },
                          {
                            label: hidingReposts ? "リポストを表示する" : "リポストを非表示",
                            icon: "repost",
                            hint: hidingReposts ? undefined : "この人がリポストしたものをタイムラインに出しません。この人の投稿は出します",
                            onPress: () => {
                              usePrefs.getState().setHideReposts(pubkey, !hidingReposts);
                              toast(hidingReposts ? "リポストを表示します" : `${name} のリポストを出さないようにしました`);
                            },
                          },
                          { label: muted ? "ミュートを解除" : "ミュート", icon: "mute", tone: muted ? "accent" : "hot", onPress: () => toggleMute(muted, listed) },
                          {
                            label: "DM で紹介する",
                            icon: "send",
                            hint: "このプロフィールを会話に送ります（カードで出ます）",
                            onPress: canSign ? () => router.push({ pathname: "/dm-share", params: { profile: pubkey } }) : explainReadonly,
                          },
                          { label: "プロフィールを共有", icon: "share", onPress: () => void shareText(`https://njump.me/${nip19.npubEncode(pubkey)}`) },
                          { label: "QR コードを表示", icon: "qr", onPress: () => router.push(`/qr/${pubkey}`) },
                        ],
                      })
                    }
                  />
                  <Button
                    size="sm"
                    icon={following ? "check" : "user-plus"}
                    label={following ? "フォロー中" : "フォロー"}
                    variant={following ? "outline" : "primary"}
                    disabled={busy}
                    style={canSign ? undefined : { opacity: 0.45 }}
                    accessibilityHint={canSign ? undefined : "署名方式でログインすると使えます"}
                    onPress={canSign ? confirmFollow : explainReadonly}
                  />
                </>
              )
            }
          />
        ) : null}
      </Window>
    </ScreenFrame>
  );
}
