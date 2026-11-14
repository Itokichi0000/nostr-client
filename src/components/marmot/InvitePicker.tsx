// Marmot のグループに招待する人を選ぶ。選んだ人ごとに、鍵パッケージ（Marmot に対応したアプリを使っている印）があるかを調べて出す
import { useFollows, useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Handle } from "@/components/Handle";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { resolvePubkey } from "@/nostr/actions";
import { useAccount } from "@/nostr/account";
import { searchDirectory, usePreloadProfiles } from "@/nostr/directory";
import { canInvite } from "@/nostr/marmot/engine";
import { t } from "@/i18n";

/** checking：調べている／yes：招待できる／no：鍵パッケージがない／unknown：調べられなかった */
export type Invitable = "checking" | "yes" | "no" | "unknown";

// i18n-ignore-next（出すときに t() を通す）
const LABEL: Record<Invitable, string> = {
  checking: "確かめています…", // i18n-ignore
  yes: "招待できます", // i18n-ignore
  no: "Marmot に対応したアプリを使っていません", // i18n-ignore
  unknown: "確かめられませんでした（通信を確かめてください）", // i18n-ignore
};

function Picked({ pubkey, state, onRemove }: { pubkey: string; state: Invitable; onRemove: () => void }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <View className="flex-row items-center gap-[10px] rounded-[14px] bg-chip px-[10px] py-[8px]" testID={`marmot-picked-${state}`}>
      <Avatar pubkey={pubkey} size={30} />
      <View className="flex-1 gap-[1px]">
        <Txt className="text-[14px] font-bold" numberOfLines={1}>
          {name}
        </Txt>
        <Txt tone={state === "yes" ? "accent" : state === "checking" ? "sub" : "hot"} className="text-[11.5px]" numberOfLines={2}>
          {t(LABEL[state])}
        </Txt>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={t("{name} を外す", { name })} hitSlop={10} onPress={onRemove} className="h-[32px] w-[32px] items-center justify-center">
        <Icon name="close" size={15} tone="sub" />
      </Pressable>
    </View>
  );
}

/**
 * 人を選ぶ欄。picked と、その人たちを招待できるか（states）を親が持つ。
 * exclude：候補に出さない人（自分・もう参加している人）
 */
export function InvitePicker({
  picked,
  onChange,
  states,
  onStates,
  exclude = [],
  max,
}: {
  picked: string[];
  onChange: (next: string[]) => void;
  states: Record<string, Invitable>;
  onStates: (update: (prev: Record<string, Invitable>) => Record<string, Invitable>) => void;
  exclude?: string[];
  max: number;
}) {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  usePreloadProfiles(follows);
  const profiles = useUserProfilesStore((s) => s.profiles);
  const [query, setQuery] = useState("");
  const hidden = useMemo(() => new Set([...exclude, ...(me ? [me] : [])]), [exclude, me]);
  const candidates = useMemo(
    () => (query.trim() ? searchDirectory(query, follows, 8) : []).filter((c) => !hidden.has(c.pubkey) && !picked.includes(c.pubkey)),
    // 名簿が増えたら探し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, follows, profiles.size, hidden, picked],
  );

  // 選んだ人が Marmot を使っているか（鍵パッケージを出しているか）を調べる
  useEffect(() => {
    for (const pubkey of picked) {
      if (states[pubkey]) continue;
      onStates((prev) => ({ ...prev, [pubkey]: "checking" }));
      canInvite(pubkey)
        .then((ok) => onStates((prev) => ({ ...prev, [pubkey]: ok ? "yes" : "no" })))
        .catch(() => onStates((prev) => ({ ...prev, [pubkey]: "unknown" })));
    }
  }, [picked, states, onStates]);

  const add = (pubkey: string) => {
    if (hidden.has(pubkey)) return toast(pubkey === me ? t("自分は、はじめから入っています") : t("もう参加しています"), "error");
    if (picked.includes(pubkey)) return;
    if (picked.length >= max) return toast(t("一度に選べるのは {n} 人までです", { n: max }), "error");
    onChange([...picked, pubkey]);
    setQuery("");
  };
  /** npub・name@domain を打ったときは、それで足す */
  const addTyped = async () => {
    const pubkey = await resolvePubkey(query);
    if (pubkey) add(pubkey);
    else if (candidates[0]) add(candidates[0].pubkey);
    else toast(t("見つかりませんでした（名前・npub・name@domain で探せます）"), "error");
  };
  const retry = (pubkey: string) =>
    onStates((prev) => {
      const next = { ...prev };
      delete next[pubkey];
      return next;
    });

  return (
    <View className="gap-[8px]">
      {picked.map((p) => (
        <View key={p} className="gap-[4px]">
          <Picked pubkey={p} state={states[p] ?? "checking"} onRemove={() => onChange(picked.filter((x) => x !== p))} />
          {states[p] === "unknown" ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("もう一度確かめる")} onPress={() => retry(p)} className="self-start px-[10px] py-[4px]">
              <Txt tone="accent" className="text-[12px] font-bold">
                {t("もう一度確かめる")}
              </Txt>
            </Pressable>
          ) : null}
        </View>
      ))}
      <TextField
        value={query}
        onChangeText={setQuery}
        placeholder={t("名前 / npub1… / name@domain で足す")}
        accessibilityLabel={t("招待する人を探す")}
        returnKeyType="done"
        autoCapitalize="none"
        autoCorrect={false}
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
  );
}
