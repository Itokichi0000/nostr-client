// グループ DM を作る（NIP-17）。参加者を選び、名前を付けて始める。暗号化は 1 対 1 と同じで、1 人ずつ封筒に入れて送る
import { useFollows, useUserProfilesStore } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Handle } from "@/components/Handle";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { resolvePubkey } from "@/nostr/actions";
import { useAccount } from "@/nostr/account";
import { searchDirectory, usePreloadProfiles } from "@/nostr/directory";
import { createGroup, MAX_GROUP } from "@/nostr/dm/store";
import { t } from "@/i18n";

export default function NewGroupScreen() {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  usePreloadProfiles(follows);
  const profiles = useUserProfilesStore((s) => s.profiles);
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const candidates = useMemo(
    () => (query.trim() ? searchDirectory(query, follows, 8) : []).filter((c) => c.pubkey !== me),
    // 名簿が増えたら探し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, follows, profiles.size, me],
  );

  const add = (pubkey: string) => {
    if (pubkey === me || picked.includes(pubkey)) return;
    if (picked.length >= MAX_GROUP) {
      toast(t("グループは {n} 人までです", { n: MAX_GROUP }), "error");
      return;
    }
    setPicked((p) => [...p, pubkey]);
    setQuery("");
  };

  /** npub・name@domain を打ったときは、それで足す */
  const addTyped = async () => {
    const pubkey = await resolvePubkey(query);
    if (pubkey) add(pubkey);
    else if (candidates[0]) add(candidates[0].pubkey);
    else toast(t("見つかりませんでした（名前・npub・name@domain で探せます）"), "error");
  };

  const start = () => {
    try {
      const key = createGroup(picked, name);
      router.replace(`/dm/${key}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  return (
    <ScreenFrame>
      <Window title={t("グループを作る")} onClose={goBack}>
        {/* iPhone：打っている欄と下のボタンがキーボードに隠れないよう、その分だけ下をあけて欄まで動かす */}
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14 }}>
          <View className="flex-row items-start gap-[8px] rounded-[16px] bg-soft px-[12px] py-[10px]">
            <Icon name="lock" size={14} tone="accent" />
            <Txt className="flex-1 text-[12.5px] leading-[19px]">
              {t("暗号化したまま数人で話せます（NIP-17）。本文は参加者にしか読めません。参加者を後から増やすと別のグループになります")}
            </Txt>
          </View>
          <View className="gap-[6px]">
            <Txt tone="sub" className="text-[12px] font-bold">
              {t("グループの名前（なくてもよい）")}
            </Txt>
            <TextField value={name} onChangeText={setName} placeholder={t("例：週末ののろし会")} accessibilityLabel={t("グループの名前")} />
          </View>
          <View className="gap-[6px]">
            <Txt tone="sub" className="text-[12px] font-bold">
              {t("参加者（{n} / {max} 人）", { n: picked.length, max: MAX_GROUP })}
            </Txt>
            <View className="flex-row flex-wrap gap-[6px]">
              {picked.map((p) => (
                <Pressable
                  key={p}
                  accessibilityRole="button"
                  accessibilityLabel={t("{name} を外す", { name: displayName(profiles.get(p), p) })}
                  onPress={() => setPicked((list) => list.filter((x) => x !== p))}
                  className="flex-row items-center gap-[6px] rounded-full bg-chip py-[4px] pl-[4px] pr-[10px]"
                >
                  <Avatar pubkey={p} size={22} />
                  <Txt className="text-[13px]" numberOfLines={1}>
                    {displayName(profiles.get(p), p)}
                  </Txt>
                  <Icon name="close" size={12} tone="sub" />
                </Pressable>
              ))}
            </View>
            <TextField
              value={query}
              onChangeText={setQuery}
              placeholder={t("名前 / npub1… / name@domain で足す")}
              accessibilityLabel={t("参加者を探す")}
              returnKeyType="done"
              onSubmitEditing={() => void addTyped()}
            />
            {candidates.map((c) => (
              <Pressable
                key={c.pubkey}
                accessibilityRole="button"
                accessibilityLabel={t("{name} を足す", { name: c.name })}
                onPress={() => add(c.pubkey)}
                className="flex-row items-center gap-[10px] py-[6px]"
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <Avatar pubkey={c.pubkey} size={28} />
                <Txt tone="accent" className="shrink text-[14px]" numberOfLines={1}>
                  {c.name}
                </Txt>
                <Handle pubkey={c.pubkey} nip05={c.nip05} />
                <View className="flex-1" />
                <Icon name="plus" size={16} tone="accent" />
              </Pressable>
            ))}
          </View>
          <Button
            label={picked.length < 2 ? t("2 人以上を選んでください") : t("{n} 人で始める", { n: picked.length + 1 })}
            icon="users"
            variant="primary"
            size="lg"
            disabled={picked.length < 2}
            onPress={start}
          />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
