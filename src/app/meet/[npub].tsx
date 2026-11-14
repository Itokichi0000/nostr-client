import { NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { changeFollow } from "@/components/followAction";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { cardColorOf } from "@/lib/cardColor";
import { feedback } from "@/lib/feedback";
import { displayName, pubkeyFromInput } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { rememberMeeting, useMetAt } from "@/lib/meetings";
import { useAccount, useCanSign } from "@/nostr/account";
import { AccentScope } from "@/theme/ThemeProvider";
import { getLang, t } from "@/i18n";

/**
 * 名刺の交換（satsosnostr://meet/<npub>）。相手の「名刺を交換」の QR（マイページの QR コード）をスマホのカメラで読むと開く。
 * 開いただけではフォローも記録もしない（知らない人のリンクで勝手にフォローしない）。押したときだけ
 */
export default function MeetScreen() {
  const params = useLocalSearchParams<{ npub: string }>();
  const pubkey = pubkeyFromInput(params.npub ?? "") ?? "";
  const me = useAccount((s) => s.pubkey);
  const profile = useProfileValue(pubkey || undefined);
  const name = pubkey ? displayName(profile, pubkey) : "";
  const follows = useFollows();
  const contacts = useNDKSessionEvent(NDKKind.Contacts);
  const canSign = useCanSign();
  const metAt = useMetAt(me, pubkey);
  const [busy, setBusy] = useState(false);
  const following = follows.has(pubkey);

  if (!pubkey || pubkey === me)
    return (
      <ScreenFrame>
        <Window title={t("名刺の交換")} onClose={goBack}>
          <View className="items-center gap-[12px] p-[24px]">
            <Txt tone="sub" className="text-center text-[14px] leading-[22px]">
              {pubkey ? t("自分の名刺です。会った人に読んでもらいましょう") : t("この名刺は読めませんでした")}
            </Txt>
            <Button label={t("戻る")} onPress={goBack} />
          </View>
        </Window>
      </ScreenFrame>
    );

  const exchange = async () => {
    if (!me) return;
    if (following) {
      rememberMeeting(me, pubkey);
      feedback.sent();
      toast(t("会った日を残しました（この端末だけ）"));
      return;
    }
    if (!canSign) return explainReadonly();
    setBusy(true);
    try {
      feedback.pop(true);
      if (!(await changeFollow(contacts, pubkey, true))) return;
      rememberMeeting(me, pubkey);
      toast(t("{name} をフォローして、会った日を残しました", { name }));
    } catch (e) {
      feedback.error();
      Alert.alert(t("フォローできませんでした"), e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <Window title={t("名刺の交換")} onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 16, alignItems: "center" }}>
          <AccentScope accent={cardColorOf(profile)} style={{ width: "100%", alignItems: "center", gap: 14 }}>
            <View className="w-full items-center gap-[10px] rounded-[28px] border border-line bg-panel px-[18px] py-[22px]">
              <Avatar pubkey={pubkey} size={96} border="accent" />
              <Txt round className="text-center text-[22px]" numberOfLines={2}>
                {name}
              </Txt>
              <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
                {metAt
                  ? t("{date} に名刺を交換しています", { date: new Date(metAt * 1000).toLocaleDateString(getLang() === "en" ? "en-US" : "ja-JP") })
                  : following
                    ? t("フォローしています。会った日を残しておけます（この端末だけ）")
                    : t("名刺を受け取りました。フォローすると、会った日もプロフィールに残ります（この端末だけ）")}
              </Txt>
            </View>
            {metAt ? null : (
              <Button
                variant="primary"
                icon={following ? "check" : "user-plus"}
                label={following ? t("会った日を残す") : t("フォローして、会った日を残す")}
                onPress={() => void exchange()}
                disabled={busy}
              />
            )}
          </AccentScope>
          {/* 会った人の御朱印がたまる（app/goshuin.tsx） */}
          {metAt ? <Button icon="pencil" label={t("御朱印帳を見る")} onPress={() => router.push("/goshuin")} /> : null}
          <Button icon="user" label={t("{name} のプロフィールを見る", { name })} onPress={() => router.replace(`/user/${pubkey}`)} />
          <Button icon="qr" label={t("自分の名刺も見せる")} onPress={() => me && router.push({ pathname: "/qr/[pubkey]", params: { pubkey: me, mode: "meet" } })} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
