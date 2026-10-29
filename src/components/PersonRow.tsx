import { NDKKind } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { useAccount, useCanSign } from "@/nostr/account";
import { Avatar } from "./Avatar";
import { Button } from "./Button";
import { changeFollow } from "./followAction";
import { useHandle } from "./note/NoteRow";
import { RowPress } from "./motion";
import { toast } from "./overlay/Toast";
import { Txt } from "./Txt";

/** フォローする・外すの小さなボタン（自分には出さない） */
export function FollowButton({ pubkey }: { pubkey: string }) {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const follows = useFollows();
  const contacts = useNDKSessionEvent(NDKKind.Contacts);
  const profile = useProfileValue(pubkey);
  const [busy, setBusy] = useState(false);
  if (!canSign || pubkey === me) return null;
  const following = follows.has(pubkey);
  const apply = async () => {
    setBusy(true);
    try {
      // 押した瞬間に手ごたえを返す（届くのを待たない。届かなかったら「ブブッ」）
      feedback.pop(!following);
      if (!(await changeFollow(contacts, pubkey, !following))) return;
      toast(following ? "フォローを外しました" : "フォローしました");
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  // 外すときは、押しまちがいで外さないように確かめる（プロフィール画面と同じ）
  const toggle = () =>
    following
      ? Alert.alert(`${displayName(profile, pubkey)} のフォローを外しますか？`, undefined, [
          { text: "やめる", style: "cancel" },
          { text: "外す", style: "destructive", onPress: apply },
        ])
      : apply();
  return (
    <Button
      size="sm"
      icon={following ? "check" : "user-plus"}
      label={following ? "フォロー中" : "フォロー"}
      variant={following ? "selected" : "outline"}
      disabled={busy}
      onPress={toggle}
    />
  );
}

/** 人の 1 行：アイコン・名前・呼び名・自己紹介の冒頭。押すとプロフィール。右に任意の部品 */
export function PersonRow({ pubkey, right, sub }: { pubkey: string; right?: ReactNode; sub?: ReactNode }) {
  const profile = useProfileValue(pubkey);
  const handle = useHandle(profile, pubkey);
  const about = typeof profile?.about === "string" ? profile.about.replace(/\s+/g, " ").trim() : "";
  return (
    <RowPress
      accessibilityRole="button"
      accessibilityLabel={`${displayName(profile, pubkey)} のプロフィール`}
      onPress={() => router.push(`/user/${pubkey}`)}
      className="flex-row items-center gap-[10px] px-[12px] py-[10px]"
    >
      <Avatar pubkey={pubkey} size={40} />
      <View className="flex-1 gap-[2px]">
        <Txt tone="accent" className="text-[15px]" numberOfLines={1}>
          {displayName(profile, pubkey)}
        </Txt>
        <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
          {handle}
        </Txt>
        {sub ??
          (about ? (
            <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
              {about}
            </Txt>
          ) : null)}
      </View>
      {right}
    </RowPress>
  );
}
