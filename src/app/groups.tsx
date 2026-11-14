// リレーのグループ（NIP-29）：入っている部屋と、リレーごとの部屋の一覧。部屋を作ることもできる
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, View } from "react-native";
import { Image } from "expo-image";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { DEV_RELAY_URL } from "@/config/relays";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { useAccount, useCanSign } from "@/nostr/account";
import { approveGroupRelay, createGroup, GROUP_RELAYS, groupHost, useGroupDirectory, useMyGroups, useWatchMyGroups, type Group, type GroupRef } from "@/nostr/groups29";
import { t } from "@/i18n";

const open = (g: GroupRef) => {
  approveGroupRelay(g.relay);
  router.push({ pathname: "/group/[id]", params: { id: g.id, relay: g.relay, name: g.name ?? "" } });
};

function GroupRow({ g }: { g: Group | GroupRef }) {
  const full = "about" in g ? g : null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("部屋 {name}", { name: g.name ?? g.id })}
      onPress={() => open(g)}
      className="flex-row items-center gap-[12px] rounded-[18px] border border-line bg-panel px-[12px] py-[10px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
    >
      <View className="h-[44px] w-[44px] items-center justify-center overflow-hidden rounded-[14px] bg-soft">
        {full?.picture ? <Image source={{ uri: full.picture }} style={{ width: 44, height: 44 }} contentFit="cover" /> : <Icon name="hash" size={20} tone="accent" />}
      </View>
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[15px] font-bold" numberOfLines={1}>
          {g.name ?? g.id}
        </Txt>
        <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
          {full?.about || groupHost(g.relay)}
        </Txt>
        {full ? (
          <Txt tone="sub" className="text-[11px]">
            {full.members !== undefined ? t("{n} 人 · ", { n: full.members }) : ""}
            {full.isOpen ? t("だれでも入れる") : t("入るには許可が要る")}
            {full.isPublic ? "" : t(" · 非公開")}
          </Txt>
        ) : null}
      </View>
      <Icon name="chevron-right" size={16} tone="sub" />
    </Pressable>
  );
}

function CreateForm({ relay, onDone }: { relay: string; onDone: () => void }) {
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [openRoom, setOpenRoom] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <View className="gap-[8px] rounded-[18px] bg-soft p-[12px]">
      <Txt className="text-[13px] font-bold">{t("{host} に部屋を作る", { host: groupHost(relay) })}</Txt>
      <TextField value={name} onChangeText={setName} placeholder={t("部屋の名前")} accessibilityLabel={t("部屋の名前")} maxLength={60} />
      <TextField value={about} onChangeText={setAbout} placeholder={t("どんな部屋か（なくてもよい）")} accessibilityLabel={t("部屋の説明")} maxLength={300} />
      <Pressable accessibilityRole="switch" accessibilityState={{ checked: openRoom }} accessibilityLabel={t("だれでも入れる")} onPress={() => setOpenRoom((v) => !v)} className="flex-row items-center gap-[8px] py-[4px]">
        <Icon name={openRoom ? "check" : "lock"} size={15} tone="accent" />
        <Txt className="text-[13px]">{openRoom ? t("だれでも入れる") : t("入るには許可が要る")}</Txt>
      </Pressable>
      <Button
        variant="primary"
        icon="plus"
        label={busy ? t("作っています…") : t("作る")}
        disabled={busy}
        onPress={async () => {
          setBusy(true);
          try {
            const g = await createGroup(relay, name, about, openRoom);
            feedback.sent();
            onDone();
            open(g);
          } catch (e) {
            toast(e instanceof Error ? e.message : String(e), "error");
          } finally {
            setBusy(false);
          }
        }}
      />
    </View>
  );
}

export default function GroupsScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const devMode = usePrefs((s) => s.relayMode === "dev");
  useWatchMyGroups(me);
  const mine = useMyGroups((s) => s.list);
  const relays = useMemo(() => (devMode ? [DEV_RELAY_URL, ...GROUP_RELAYS] : GROUP_RELAYS), [devMode]);
  const [relay, setRelay] = useState(relays[0]);
  const [creating, setCreating] = useState(false);
  const { groups, loading } = useGroupDirectory(relay);
  return (
    <ScreenFrame>
      <Window title={t("グループ")} onClose={goBack}>
        <FlatList
          data={groups}
          keyExtractor={(g) => `${g.relay}'${g.id}`}
          // 部屋を作る欄を打っているときも、1 回で「作る」を押せるように（既定ではキーボードを閉じるだけになる）
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ padding: 14, gap: 8 }}
          ListHeaderComponent={
            <View className="gap-[10px] pb-[4px]">
              <Txt tone="sub" className="text-[12.5px] leading-[19px]">
                {t("リレーが持つ、話題ごとの部屋（NIP-29）。Discord のチャンネルのように話せます。部屋の発言は、その部屋のリレーにだけ届きます")}
              </Txt>
              {mine.length > 0 ? (
                <View className="gap-[8px]">
                  <Txt className="text-[13px] font-bold">{t("入っている部屋")}</Txt>
                  {mine.map((g) => (
                    <GroupRow key={`${g.relay}'${g.id}`} g={g} />
                  ))}
                </View>
              ) : null}
              <Txt className="pt-[6px] text-[13px] font-bold">{t("部屋をさがす")}</Txt>
              <ScrollView scrollsToTop={false} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {relays.map((r) => (
                  <Button key={r} size="sm" icon="server" label={groupHost(r)} variant={r === relay ? "selected" : "outline"} accessibilityState={{ selected: r === relay }} onPress={() => setRelay(r)} />
                ))}
              </ScrollView>
              {canSign ? (
                creating ? (
                  <CreateForm relay={relay} onDone={() => setCreating(false)} />
                ) : (
                  <Button variant="accent" icon="plus" label={t("このリレーに部屋を作る")} onPress={() => setCreating(true)} />
                )
              ) : null}
            </View>
          }
          renderItem={({ item }) => <GroupRow g={item} />}
          ListEmptyComponent={loading ? <SkeletonRows count={4} /> : <EmptyState title={t("部屋が見つかりません")} body={t("{host} に部屋がないか、つながりません", { host: groupHost(relay) })} />}
        />
      </Window>
    </ScreenFrame>
  );
}
