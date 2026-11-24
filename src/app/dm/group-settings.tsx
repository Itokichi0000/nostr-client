// グループの設定（LINE のグループの設定・Discord のサーバーの設定）：名前・アイコン（絵文字）・自分の呼び名・参加者・
// 参加者を足す（NIP-17 では参加者の組が変わると別のグループになる）・退出
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { ConversationAvatar, useConversationName, useMembers } from "@/components/dm/DmParts";
import { Icon, type IconName } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { PeoplePicker } from "@/components/story/PeoplePicker";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount, useCanSign } from "@/nostr/account";
import { usePreloadProfiles } from "@/nostr/directory";
import { leaveGroup, renameAndTell, setGroupIcon, setNickname } from "@/nostr/dm/chatActions";
import { setMutedConv, useConvPrefs } from "@/nostr/dm/convPrefs";
import { chatState, MAX_NICK } from "@/nostr/dm/extras";
import { createGroup, MAX_GROUP, useDmStore } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";
import { isGroupKey } from "@/nostr/dm/wrap";
import { openConvMuteMenu } from "@/components/dm/convMuteMenu";
import { t } from "@/i18n";

/** グループのアイコンに選べる絵文字 */
const ICONS = ["🔥", "🌙", "⚡", "₿", "🎉", "🍜", "☕", "🎮", "🎵", "📚", "🏕️", "🌸", "🐱", "🐶", "🦊", "🐸", "💜", "🌈", "🚀", "🧡", "🍻", "⚽", "💼", "🏠"];

const EMPTY: DmMessage[] = [];

export default function GroupSettingsScreen() {
  const { conv = "" } = useLocalSearchParams<{ conv: string }>();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const members = useMembers(conv);
  const name = useConversationName(conv);
  const subject = useDmStore((s) => s.groups[conv]?.subject ?? "");
  const icon = useDmStore((s) => s.groups[conv]?.icon);
  const all = useDmStore((s) => s.byPeer[conv] ?? EMPTY);
  const chat = useMemo(() => chatState(all, me), [all, me]);
  const muted = useConvPrefs((s) => s.muted.includes(conv));
  usePreloadProfiles(members);
  const profiles = useUserProfilesStore(useShallow((s) => members.map((p) => s.profiles.get(p))));
  const [rename, setRename] = useState(subject);
  const myNick = me ? (chat.nicks.get(me) ?? "") : "";
  const [nick, setNick] = useState(myNick);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>, done: string) => {
    if (!canSign) {
      toast(t("署名方式でログインすると使えます"), "error");
      return;
    }
    setBusy(true);
    feedback.send();
    try {
      await fn();
      toast(done);
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  /** 参加者を足す：NIP-17 では参加者の組が変わると別のグループになるので、同じ名前で新しいグループを作る */
  const addPeople = (people: string[]) => {
    setAdding(false);
    const next = [...new Set([...members, ...people])].filter((p) => p !== me);
    if (next.length === members.length) return;
    try {
      const key = createGroup(next, subject || undefined);
      router.replace(`/dm/${key}`);
      toast(t("参加者を足した新しいグループを作りました"));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const leave = () =>
    Alert.alert(
      t("グループを退出しますか？"),
      t("参加者に「退出しました」と知らせ、この端末の一覧から外して通知を切ります。NIP-17 のしくみ上、ほかの人がこのグループに送ると、あなたにも届きます。"),
      [
        { text: t("やめる"), style: "cancel" },
        {
          text: t("退出する"),
          style: "destructive",
          onPress: () =>
            void run(async () => {
              await leaveGroup(conv);
              router.replace("/dm");
            }, t("グループを退出しました")),
        },
      ],
    );

  if (!isGroupKey(conv) || members.length === 0)
    return (
      <ScreenFrame>
        <Window title={t("グループの設定")} onClose={goBack}>
          <View className="p-[20px]">
            <Txt tone="sub">{t("このグループが見つかりません")}</Txt>
          </View>
        </Window>
      </ScreenFrame>
    );

  return (
    <ScreenFrame>
      <Window title={t("グループの設定")} onClose={goBack}>
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 16 }}>
          <View className="items-center gap-[6px]">
            <ConversationAvatar conv={conv} size={84} border="accent" />
            <Txt round className="text-center text-[19px]" numberOfLines={2}>
              {name}
            </Txt>
            <Txt tone="sub" className="text-[12px]">
              {t("あなたと {n} 人 · 暗号化されたグループ（NIP-17）", { n: members.length })}
            </Txt>
          </View>

          <Section icon="edit" title={t("グループの名前")}>
            <View className="flex-row items-center gap-[8px]">
              <View className="flex-1">
                <TextField value={rename} onChangeText={(t) => setRename(t.slice(0, 100))} placeholder={t("例：週末ののろし会")} accessibilityLabel={t("グループの名前")} />
              </View>
              <Button
                size="sm"
                variant="primary"
                label={t("変える")}
                disabled={busy || !rename.trim() || rename.trim() === subject}
                onPress={() => {
                  // 秘密鍵（nsec1…）が入っていたら送らない（名前は参加者みんなに届く）
                  if (!stopIfSecret(rename)) void run(() => renameAndTell(conv, rename), t("名前を変えて、参加者に知らせました"));
                }}
              />
            </View>
          </Section>

          <Section icon="smile" title={t("グループのアイコン")}>
            <View className="flex-row flex-wrap gap-[8px]" accessibilityRole="radiogroup">
              {ICONS.map((e) => {
                const on = icon === e;
                return (
                  <Pressable
                    key={e}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    aria-checked={on}
                    accessibilityLabel={t("アイコン {icon}", { icon: e })}
                    disabled={busy}
                    onPress={() => void run(() => setGroupIcon(conv, e), t("アイコンを {icon} にしました", { icon: e }))}
                    className={`h-[44px] w-[44px] items-center justify-center rounded-full ${on ? "bg-accent" : "bg-chip"}`}
                    style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                  >
                    <Txt className="text-[22px]" maxFontSizeMultiplier={1}>
                      {e}
                    </Txt>
                  </Pressable>
                );
              })}
            </View>
          </Section>

          <Section icon="user" title={t("このグループでのあなたの呼び名")}>
            <View className="flex-row items-center gap-[8px]">
              <View className="flex-1">
                <TextField
                  value={nick}
                  // 字数で切る前に秘密鍵を見る（切ると秘密鍵の形でなくなり、見つけられない）
                  onChangeText={(t) => {
                    if (!stopIfSecret(t)) setNick(t.slice(0, MAX_NICK));
                  }}
                  placeholder={t("プロフィールの名前のまま")}
                  accessibilityLabel={t("このグループでの呼び名")}
                />
              </View>
              <Button
                size="sm"
                variant="primary"
                label={t("決める")}
                disabled={busy || nick.trim() === myNick}
                onPress={() => {
                  if (!stopIfSecret(nick)) void run(() => setNickname(conv, nick), nick.trim() ? t("呼び名を決めました") : t("呼び名を元に戻しました"));
                }}
              />
            </View>
            <Txt tone="sub" className="text-[11.5px]">
              {t("このグループの中だけで使う名前です（Discord のニックネーム）")}
            </Txt>
          </Section>

          <Section icon="users" title={t("参加者（あなたと {n} 人）", { n: members.length })}>
            {members.map((p, i) => {
              const nickname = chat.nicks.get(p);
              const left = chat.left.has(p);
              return (
                <Pressable
                  key={p}
                  accessibilityRole="link"
                  accessibilityLabel={t("{name}のプロフィール", { name: displayName(profiles[i], p) + (nickname ? t("（{nick}）", { nick: nickname }) : "") + (left ? t("、退出") : "") })}
                  onPress={() => router.push(`/user/${p}`)}
                  className="flex-row items-center gap-[10px] py-[4px]"
                  style={({ pressed }) => ({ opacity: pressed ? 0.6 : left ? 0.5 : 1 })}
                >
                  <Avatar pubkey={p} size={36} />
                  <View className="flex-1">
                    <Txt className="text-[14px] font-bold" numberOfLines={1}>
                      {nickname ?? displayName(profiles[i], p)}
                    </Txt>
                    {nickname || left ? (
                      <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
                        {[nickname ? displayName(profiles[i], p) : "", left ? t("退出しました") : ""].filter(Boolean).join(" · ")}
                      </Txt>
                    ) : null}
                  </View>
                  <Icon name="chevron-right" size={14} tone="sub" />
                </Pressable>
              );
            })}
            {members.length < MAX_GROUP ? (
              <View className="flex-row">
                <Button size="sm" variant="accent" icon="user-plus" label={t("参加者を足す")} onPress={() => setAdding(true)} />
              </View>
            ) : null}
            <Txt tone="sub" className="text-[11.5px] leading-[17px]">
              {t("NIP-17 では参加者の組でグループが決まるので、足すと同じ名前の新しいグループになります（前のやりとりは前のグループに残ります）")}
            </Txt>
          </Section>

          <Section icon="bell" title={t("通知")}>
            <View className="flex-row">
              <Button
                size="sm"
                icon={muted ? "bell" : "mute"}
                label={muted ? t("通知を入れる") : t("通知を切る")}
                onPress={() => (muted ? setMutedConv(conv, false) : openConvMuteMenu(conv))}
              />
            </View>
            <Txt tone="sub" className="text-[11.5px]">
              {t("通知を切っても、あなたへのメンション（@みんなを含む）は知らせます")}
            </Txt>
          </Section>

          <Button icon="user-x" label={t("グループを退出する")} disabled={busy || !canSign} onPress={leave} style={{ marginTop: 4, height: 42 }} />
        </ScrollView>
        <PeoplePicker
          visible={adding}
          initial={[]}
          title={t("足す人を選ぶ")}
          searchLabel={t("足す人を名前でさがす")}
          max={MAX_GROUP - members.length}
          doneLabel={(n) => t("{n} 人を足す", { n })}
          onDone={addPeople}
          onClose={() => setAdding(false)}
        />
      </Window>
    </ScreenFrame>
  );
}

function Section({ icon, title, children }: { icon: IconName; title: string; children: React.ReactNode }) {
  return (
    <View className="gap-[10px] rounded-[20px] border border-line bg-panel px-[14px] py-[12px]">
      <View className="flex-row items-center gap-[8px]">
        <Icon name={icon} size={15} tone="accent" />
        <Txt round className="text-[14px]">
          {title}
        </Txt>
      </View>
      {children}
    </View>
  );
}
