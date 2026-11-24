import { NDKKind, nip19 } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { Button } from "@/components/Button";
import { useRiseCount } from "@/components/Flair";
import { openSheet } from "@/components/overlay/ActionSheet";
import { explainReadonly, openMuteMenu, openUserReportMenu } from "@/components/note/noteMenu";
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
// Amethyst・リスト：人のリスト（kind 30000）に足す
import { openAddToListMenu } from "@/components/note/addToListMenu";
import { isEnglish, t, tc } from "@/i18n";
import { isPlayOn } from "@/lib/play/flags";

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
  // 自分で「フォロー」を押して、本当に「フォロー中」になったら（フォロー一覧がリレーに届いたら）、ボタンがぷにっと弾む
  const [asked, setAsked] = useState(false);
  const followPops = useRiseCount(following && asked);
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
        .then(() => toast(t("ミュートを解除しました")))
        .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
    if (!inList) return void run();
    Alert.alert(t("{name} のミュートを解除しますか？", { name }), t("ほかのアプリと共有しているミュート一覧（NIP-51）からも外します。"), [
      { text: t("やめる"), style: "cancel" },
      { text: tc("unmute", "解除する"), onPress: run },
    ]);
  };
  const isMe = pubkey === me;

  const onFollow = async () => {
    setBusy(true);
    try {
      // 押した瞬間に手ごたえを返す（届くのを待たない。届かなかったら「ブブッ」）
      feedback.pop(!following);
      if (!following) setAsked(true);
      if (!(await changeFollow(contacts, pubkey, !following))) return;
    } catch (e) {
      feedback.error();
      Alert.alert(t("フォローを変更できませんでした"), e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const confirmFollow = () =>
    following
      ? Alert.alert(t("{name} のフォローを外しますか？", { name }), undefined, [
          { text: t("やめる"), style: "cancel" },
          { text: tc("unfollow", "外す"), style: "destructive", onPress: onFollow },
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
                  <Button icon="edit" label={t("プロフィールを編集")} style={{ flex: 1 }} onPress={canSign ? () => router.push("/profile-edit") : explainReadonly} />
                  <ProfileIconButton icon="share" label={t("プロフィールを共有")} onPress={() => void shareText(`https://njump.me/${nip19.npubEncode(pubkey)}`)} />
                </>
              ) : (
                <>
                  <Button
                    icon={following ? "check" : "user-plus"}
                    label={following ? t("フォロー中") : t("フォロー")}
                    variant={following ? "outline" : "primary"}
                    celebrate={followPops}
                    disabled={busy}
                    compact
                    // 「フォロー中」（アイコンつき）のほうが長いので、少し広く取る（375 の幅でも両方が切れないように）
                    style={[{ flex: 1.2 }, canSign ? undefined : { opacity: 0.45 }]}
                    accessibilityHint={canSign ? undefined : t("署名方式でログインすると使えます")}
                    onPress={canSign ? confirmFollow : explainReadonly}
                  />
                  {/* 読み取り専用では押せない理由を知らせる（disabled にして黙らせない。見た目は薄いまま） */}
                  {/* アイコンは付けない（付けると 390 の幅で「メッセ…」と切れる） */}
                  <Button
                    compact
                    // 英語は「Message」だと 375 の幅で切れるので「DM」
                    label={isEnglish() ? "DM" : t("メッセージ")}
                    accessibilityLabel={t("メッセージ")}
                    variant="accent"
                    style={[{ flex: 1 }, canSign ? undefined : { opacity: 0.45 }]}
                    accessibilityHint={canSign ? undefined : t("署名方式でログインすると使えます")}
                    onPress={canSign ? () => router.push(`/dm/${pubkey}`) : explainReadonly}
                  />
                  <ProfileIconButton
                    icon="zap"
                    label="Zap"
                    dim={!canSign}
                    hint={canSign ? undefined : t("署名方式でログインすると使えます")}
                    onPress={canSign ? () => router.push({ pathname: "/zap", params: { pubkey } }) : explainReadonly}
                  />
                  {/* あまり使わない操作は「⋯」にまとめる（上は 5 つまで。奥は「共有・紹介」「そのほか」） */}
                  <ProfileIconButton
                    icon="more"
                    label={t("そのほかの操作（投稿の通知・共有・リスト・ミュート・通報）")}
                    onPress={() =>
                      openSheet({
                        title: name,
                        items: [
                          {
                            label: postAlert ? t("投稿の通知を止める") : t("投稿したら知らせる"),
                            icon: "bell",
                            onPress: () => {
                              usePrefs.getState().setPostAlert(pubkey, !postAlert);
                              toast(postAlert ? t("投稿の通知を止めました") : t("{name} が投稿したら知らせます", { name }));
                            },
                          },
                          {
                            label: t("共有・紹介"),
                            icon: "share",
                            onPress: () =>
                              openSheet({
                                title: t("共有・紹介"),
                                items: [
                                  { label: t("プロフィールを共有"), icon: "share", onPress: () => void shareText(`https://njump.me/${nip19.npubEncode(pubkey)}`) },
                                  {
                                    label: t("DM で紹介する"),
                                    icon: "send",
                                    onPress: canSign ? () => router.push({ pathname: "/dm-share", params: { profile: pubkey } }) : explainReadonly,
                                  },
                                  { label: t("QR コードを表示"), icon: "qr", onPress: () => router.push(`/qr/${pubkey}`) },
                                ],
                              }),
                          },
                          { label: t("リストに追加…"), icon: "users", onPress: canSign ? () => openAddToListMenu(pubkey, name) : explainReadonly },
                          { label: muted ? t("ミュートを解除") : t("ミュート"), icon: "mute", tone: muted ? "accent" : "hot", onPress: () => toggleMute(muted, listed) },
                          { label: t("通報…"), icon: "flag", tone: "hot", onPress: () => openUserReportMenu(pubkey, name) },
                          {
                            label: t("そのほか…"),
                            icon: "more",
                            onPress: () =>
                              openSheet({
                                title: t("そのほか"),
                                items: [
                                  { label: t("メモを書く（自分だけ）"), icon: "edit", onPress: () => openPersonNote(pubkey) },
                                  { label: t("この人の投稿をさがす"), icon: "search", onPress: () => router.push({ pathname: "/search", params: { author: pubkey } }) },
                                  // 相性チェック（遊び機能 compat。オンのときだけ）
                                  ...(isPlayOn("compat") ? [{ label: t("相性チェック"), icon: "heart" as const, onPress: () => router.push(`/compat/${pubkey}`) }] : []),
                                  {
                                    label: hidingReposts ? t("リポストを表示する") : t("リポストを非表示"),
                                    icon: "repost",
                                    onPress: () => {
                                      usePrefs.getState().setHideReposts(pubkey, !hidingReposts);
                                      toast(hidingReposts ? t("リポストを表示します") : t("{name} のリポストを出さないようにしました", { name }));
                                    },
                                  },
                                ],
                              }),
                          },
                        ],
                      })
                    }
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
