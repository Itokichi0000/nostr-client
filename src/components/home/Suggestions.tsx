// はじめての人へのおすすめ：フォローが少ないあいだ、ホームの上に「日本語でよく話している人」を並べる。
// 選んで「まとめてフォロー」できる。× で閉じたら、もう出さない
import { NDKKind } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useCanSign } from "@/nostr/account";
import { useSuggestedPeople } from "@/nostr/suggest";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar } from "../Avatar";
import { Button } from "../Button";
import { changeFollow } from "../followAction";
import { Icon } from "../icons/Icon";
import { explainReadonly } from "../note/noteMenu";
import { toast } from "../overlay/Toast";
import { Txt } from "../Txt";

/** これより少ないフォローのあいだは、おすすめを出す */
export const SUGGEST_UNDER = 10;

function PersonCard({ pubkey, on, onToggle }: { pubkey: string; on: boolean; onToggle: () => void }) {
  const profile = useProfileValue(pubkey);
  const { colors } = useTheme();
  const name = displayName(profile, pubkey);
  const about = typeof profile?.about === "string" ? profile.about.replace(/\s+/g, " ").trim() : "";
  return (
    <View
      className="w-[148px] items-center gap-[6px] rounded-[18px] bg-panel px-[10px] pb-[10px] pt-[12px]"
      style={{ borderWidth: 1.5, borderColor: on ? colors.accent : colors.line }}
    >
      <Pressable accessibilityRole="link" accessibilityLabel={`${name} のプロフィール`} onPress={() => router.push(`/user/${pubkey}`)}>
        <Avatar pubkey={pubkey} size={52} />
      </Pressable>
      <Txt className="text-center text-[13.5px] font-bold" numberOfLines={1}>
        {name}
      </Txt>
      <Txt tone="sub" className="h-[32px] text-center text-[11px] leading-[16px]" numberOfLines={2}>
        {about || " "}
      </Txt>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        accessibilityLabel={`${name} をまとめてフォローに入れる`}
        onPress={onToggle}
        className={`h-[30px] flex-row items-center gap-[4px] self-stretch justify-center rounded-full ${on ? "bg-accent" : "bg-chip"}`}
      >
        <Icon name={on ? "check" : "user-plus"} size={14} tone={on ? "panel" : "fg"} weight={2.4} />
        <Txt tone={on ? "panel" : "fg"} className="text-[12px] font-bold">
          {on ? "選んだ" : "選ぶ"}
        </Txt>
      </Pressable>
    </View>
  );
}

export function Suggestions({ me, follows }: { me: string | null; follows: Set<string> }) {
  const dismissed = usePrefs((s) => s.suggestDismissed);
  const show = !dismissed && follows.size < SUGGEST_UNDER;
  const { people, loading } = useSuggestedPeople(show, me, follows);
  const contacts = useNDKSessionEvent(NDKKind.Contacts);
  const canSign = useCanSign();
  // 外したい人だけを外す（はじめは全員を選んでおく）
  const [off, setOff] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  if (!show || (!loading && people.length === 0)) return null;
  const picked = people.filter((p) => !off.has(p));

  const followAll = async () => {
    if (!canSign) return explainReadonly();
    if (picked.length === 0) return toast("フォローする人を選んでください", "error");
    setBusy(true);
    try {
      if (!(await changeFollow(contacts, picked, true))) return;
      feedback.sent();
      toast(`${picked.length} 人をフォローしました`);
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="mx-[12px] mb-[12px] gap-[10px] rounded-[20px] rounded-tl-[6px] bg-soft py-[12px]">
      <View className="flex-row items-start gap-[8px] px-[14px]">
        <Icon name="sparkles" size={18} tone="accent" />
        <View className="flex-1 gap-[2px]">
          <Txt round className="text-[14.5px]">
            はじめの狼煙仲間に
          </Txt>
          <Txt tone="sub" className="text-[12px] leading-[17px]">
            この 2 日、日本語でよく話している人たち。選んでまとめてフォローできます
          </Txt>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="おすすめを閉じる"
          hitSlop={8}
          onPress={() => usePrefs.getState().setSuggestDismissed(true)}
          className="h-[28px] w-[28px] items-center justify-center rounded-full bg-panel"
        >
          <Icon name="close" size={14} tone="sub" />
        </Pressable>
      </View>
      {loading && people.length === 0 ? (
        <Txt tone="sub" className="px-[14px] text-[12px]">
          探しています…
        </Txt>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 12 }}>
          {people.map((p) => (
            <PersonCard
              key={p}
              pubkey={p}
              on={!off.has(p)}
              onToggle={() => {
                feedback.tap();
                setOff((s) => {
                  const n = new Set(s);
                  if (n.has(p)) n.delete(p);
                  else n.add(p);
                  return n;
                });
              }}
            />
          ))}
        </ScrollView>
      )}
      {people.length > 0 ? (
        <View className="px-[12px]">
          <Button
            icon="user-plus"
            variant="primary"
            label={busy ? "フォローしています…" : `まとめてフォロー（${picked.length} 人）`}
            disabled={busy}
            onPress={followAll}
          />
        </View>
      ) : null}
    </View>
  );
}
