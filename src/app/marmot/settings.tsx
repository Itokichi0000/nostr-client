// Marmot のグループのメンバーと設定：名前を変える・人を招待する・外す・管理者にする・抜ける
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { InvitePicker, type Invitable } from "@/components/marmot/InvitePicker";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount, useCanSign } from "@/nostr/account";
import {
  deleteMarmotGroupLocally,
  inviteToMarmotGroup,
  leaveMarmotGroup,
  MAX_MARMOT_MEMBERS,
  removeFromMarmotGroup,
  renameMarmotGroup,
  retryMarmotWelcome,
  setMarmotAdmins,
} from "@/nostr/marmot/engine";
import { useMarmot, type MarmotGroup } from "@/nostr/marmot/state";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

function Member({ pubkey, group, me, iAmAdmin, busy, run }: {
  pubkey: string; group: MarmotGroup; me: string; iAmAdmin: boolean; busy: boolean; run: (label: string, fn: () => Promise<void>) => void;
}) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const admin = group.admins.includes(pubkey);
  const waiting = group.undelivered.includes(pubkey);
  const remove = () =>
    Alert.alert(`${name} を外しますか？`, "外された人は、これより後のひとことを読めなくなります", [
      { text: "やめる", style: "cancel" },
      { text: "外す", style: "destructive", onPress: () => run(`${name} を外しました`, () => removeFromMarmotGroup(group.id, pubkey)) },
    ]);
  const toggleAdmin = () =>
    run(admin ? `${name} を管理者から外しました` : `${name} を管理者にしました`, () =>
      setMarmotAdmins(group.id, admin ? group.admins.filter((p) => p !== pubkey) : [...group.admins, pubkey]),
    );
  return (
    <View className="gap-[6px] border-b border-line px-[14px] py-[10px]">
      <View className="flex-row items-center gap-[10px]">
        <Avatar pubkey={pubkey} size={36} />
        <View className="flex-1 gap-[1px]">
          <Txt className="text-[14.5px] font-bold" numberOfLines={1} onPress={() => router.push(`/user/${pubkey}`)}>
            {name}
            {pubkey === me ? "（あなた）" : ""}
          </Txt>
          <Txt tone={waiting ? "hot" : "sub"} className="text-[11.5px]">
            {waiting ? "招待がまだ届いていません" : admin ? "管理者" : "メンバー"}
          </Txt>
        </View>
        {waiting ? (
          <Button
            size="sm"
            label="招待を送り直す"
            disabled={busy}
            onPress={() =>
              run("招待を送り直しました", async () => {
                if (!(await retryMarmotWelcome(group.id, pubkey))) throw new Error("まだ届きませんでした");
              })
            }
          />
        ) : null}
      </View>
      {iAmAdmin && pubkey !== me && group.status === "active" ? (
        <View className="flex-row gap-[8px] pl-[46px]">
          <Button size="sm" label={admin ? "管理者から外す" : "管理者にする"} accessibilityLabel={`${name} を${admin ? "管理者から外す" : "管理者にする"}`} disabled={busy} onPress={toggleAdmin} />
          <Button size="sm" label="グループから外す" accessibilityLabel={`${name} をグループから外す`} disabled={busy} onPress={remove} />
        </View>
      ) : null}
    </View>
  );
}

function Settings({ group, me }: { group: MarmotGroup; me: string }) {
  const canSign = useCanSign();
  const [name, setName] = useState(group.name);
  const [about, setAbout] = useState(group.description);
  const [picked, setPicked] = useState<string[]>([]);
  const [states, setStates] = useState<Record<string, Invitable>>({});
  const [busy, setBusy] = useState(false);
  const active = group.status === "active" && group.supported;
  const iAmAdmin = group.admins.includes(me);

  const run = (done: string, fn: () => Promise<void>) => {
    if (!canSign) return explainReadonly();
    if (busy) return;
    setBusy(true);
    void fn()
      .then(() => toast(done, "ok"))
      .catch((e) => toast(message(e), "error"))
      .finally(() => setBusy(false));
  };

  const invite = () =>
    run("招待しました", async () => {
      // 1 人ずつ（グループの状態を 1 つずつ進める）
      for (const pubkey of picked) await inviteToMarmotGroup(group.id, pubkey);
      setPicked([]);
    });
  const leave = () =>
    Alert.alert(
      group.members.length <= 1 ? "このグループを消しますか？" : "このグループから抜けますか？",
      "この端末から、グループと履歴を消します。抜けたあとのひとことは読めません",
      [
        { text: "やめる", style: "cancel" },
        {
          text: group.members.length <= 1 ? "消す" : "抜ける",
          style: "destructive",
          onPress: () =>
            run("グループから抜けました", async () => {
              await leaveMarmotGroup(group.id);
              router.replace("/marmot");
            }),
        },
      ],
    );
  const drop = () =>
    Alert.alert("この端末からグループを消しますか？", "グループと履歴を、この端末から消します", [
      { text: "やめる", style: "cancel" },
      {
        text: "消す",
        style: "destructive",
        onPress: () => {
          setBusy(true);
          void deleteMarmotGroupLocally(group.id)
            .then(() => router.replace("/marmot"))
            .catch((e) => toast(message(e), "error"))
            .finally(() => setBusy(false));
        },
      },
    ]);

  const canInvitePicked = picked.length > 0 && picked.every((p) => states[p] === "yes");
  const renamed = name.trim() !== group.name || about.trim() !== group.description;

  return (
    <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ paddingBottom: 32 }}>
      {active && iAmAdmin ? (
        <View className="gap-[8px] p-[14px]">
          <Txt tone="sub" className="text-[12px] font-bold">
            名前と説明
          </Txt>
          <TextField value={name} onChangeText={setName} accessibilityLabel="グループの名前" maxLength={60} />
          <TextField value={about} onChangeText={setAbout} placeholder="どんなグループか（なくてもよい）" accessibilityLabel="グループの説明" maxLength={200} />
          <Button
            label="名前と説明を変える"
            disabled={busy || !renamed || !name.trim()}
            onPress={() => {
              if (stopIfSecret(name, about)) return;
              run("変えました", () => renameMarmotGroup(group.id, name, about));
            }}
          />
        </View>
      ) : group.description ? (
        <View className="p-[14px]">
          <Txt tone="sub" className="text-[13px] leading-[20px]">
            {group.description}
          </Txt>
        </View>
      ) : null}

      <Txt tone="sub" className="px-[14px] pb-[4px] pt-[10px] text-[12px] font-bold">
        メンバー（{group.members.length} 人）
      </Txt>
      {group.members.map((p) => (
        <Member key={p} pubkey={p} group={group} me={me} iAmAdmin={iAmAdmin} busy={busy} run={run} />
      ))}

      {active && iAmAdmin ? (
        <View className="gap-[8px] p-[14px]">
          <Txt tone="sub" className="text-[12px] font-bold">
            人を招待する
          </Txt>
          <InvitePicker
            picked={picked}
            onChange={setPicked}
            states={states}
            onStates={setStates}
            exclude={group.members}
            max={Math.max(1, Math.min(10, MAX_MARMOT_MEMBERS - group.members.length))}
          />
          {picked.length > 0 ? <Button variant="primary" icon="user-plus" label={busy ? "招待しています…" : `${picked.length} 人を招待する`} disabled={busy || !canInvitePicked} onPress={invite} /> : null}
        </View>
      ) : active ? (
        <Txt tone="sub" className="p-[14px] text-[12px] leading-[18px]">
          人を招待する・外す・名前を変えるのは、管理者だけができます
        </Txt>
      ) : null}

      <View className="gap-[6px] p-[14px]">
        <Txt tone="sub" className="text-[12px] font-bold">
          グループのリレー
        </Txt>
        <Txt tone="sub" className="text-[12px] leading-[18px]">
          {group.relays.map(hostOf).join("、") || "なし"}
        </Txt>
        <Txt tone="sub" className="text-[11.5px] leading-[17px]">
          リレーに出るのは暗号文だけです。だれが参加しているか・だれが書いたかは、リレーにはわかりません
        </Txt>
      </View>

      <View className="items-start gap-[8px] p-[14px]">
        {active ? <Button label={group.members.length <= 1 ? "このグループを消す" : "グループから抜ける"} disabled={busy} onPress={leave} /> : <Button label="この端末から消す" disabled={busy} onPress={drop} />}
        {active && iAmAdmin && group.members.length > 1 && group.admins.filter((p) => group.members.includes(p)).length <= 1 ? (
          <Txt tone="sub" className="text-[11.5px] leading-[17px]">
            管理者があなただけのときは、抜ける前にほかの人を管理者にしてください
          </Txt>
        ) : null}
      </View>
    </ScrollView>
  );
}

export default function MarmotSettingsScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const me = useAccount((s) => s.pubkey);
  const id = typeof params.id === "string" ? params.id : "";
  const group = useMarmot((s) => s.groups[id]);
  return (
    <ScreenFrame>
      <Window title={group?.name ?? "グループ"} status="メンバーと設定" onClose={goBack}>
        {group && me ? <Settings key={`${me}:${group.id}`} group={group} me={me} /> : <EmptyState title="グループが見つかりません" />}
      </Window>
    </ScreenFrame>
  );
}
