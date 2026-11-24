// グループチャット（Marmot）を作る：名前を付け、Marmot に対応したアプリを使っている人を選んで招待する。
// - 招待する人は、フォローの人のうち Marmot を使っている人を上に並べる（InvitePicker の Suggestions）。だれもいなくても作れる（あとで招待できる）
// - グループチャットをまだはじめていない・読み込めなかったときは、そのわけと次にすることを出す（読み込み中のまま止めない）
// - 作っているあいだは段階（確かめる → 作る → 招待する）を出す。招待できなかった人がいても、グループは作れたものとして開く
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { CompatNotice } from "@/components/marmot/CompatNotice";
import { InvitePicker, type Invitable } from "@/components/marmot/InvitePicker";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount, useCanSign } from "@/nostr/account";
import { signsWithoutAsking } from "@/nostr/footprints";
import { createMarmotGroup, enableMarmot, MAX_MARMOT_MEMBERS, type CreateStep } from "@/nostr/marmot/engine";
import { isMarmotOn } from "@/nostr/marmot/flags";
import { useMarmot } from "@/nostr/marmot/state";
import { t } from "@/i18n";

/** 作っているあいだの文 */
function stepLabel(step: CreateStep | null): string {
  if (!step || step.kind === "checking") return t("招待する人を確かめています…");
  if (step.kind === "creating") return t("グループを作っています…");
  return t("招待を送っています（{done}/{total}）…", { done: step.done + 1, total: step.total });
}

export default function NewMarmotGroupScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const phase = useMarmot((s) => s.phase);
  const error = useMarmot((s) => s.error);
  const on = isMarmotOn(me);
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [states, setStates] = useState<Record<string, Invitable>>({});
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<CreateStep | null>(null);
  const [starting, setStarting] = useState(false);

  const blocked = picked.filter((p) => states[p] !== "yes");
  const cannot = busy || !name.trim() || blocked.length > 0;
  const label = busy
    ? stepLabel(step)
    : !name.trim()
      ? t("グループの名前を入れてください")
      : blocked.length > 0
        ? picked.some((p) => (states[p] ?? "checking") === "checking")
          ? t("招待できるか確かめています…")
          : t("招待できない人を外してください")
        : picked.length === 0
          ? t("ひとりではじめる（あとで招待できます）")
          : t("{n} 人ではじめる", { n: picked.length + 1 });

  const start = async () => {
    if (!me) return;
    if (!canSign) return explainReadonly();
    setStarting(true);
    try {
      await enableMarmot(me);
    } catch (e) {
      toast(t("はじめられませんでした：{reason}", { reason: e instanceof Error ? e.message : String(e) }), "error");
    } finally {
      setStarting(false);
    }
  };

  const create = async () => {
    if (!canSign) return explainReadonly();
    if (cannot || stopIfSecret(name, about)) return;
    setBusy(true);
    setStep(null);
    try {
      const made = await createMarmotGroup(name, about, picked, setStep);
      feedback.send();
      router.replace({ pathname: "/marmot/[id]", params: { id: made.id } });
      if (made.notInvited.length > 0) {
        // だれを招待できなかったか・なぜかを出す（作れたグループはそのまま開く）
        const profiles = useUserProfilesStore.getState().profiles;
        const lines = made.notInvited.slice(0, 5).map((x) => t("{name}：{text}", { name: displayName(profiles.get(x.pubkey), x.pubkey), text: x.reason.slice(0, 80) }));
        if (made.notInvited.length > 5) lines.push(t("ほか {n} 人", { n: made.notInvited.length - 5 }));
        Alert.alert(t("{n} 人を招待できませんでした", { n: made.notInvited.length }), `${lines.join("\n")}\n\n${t("グループは作れています。グループの設定から招待し直せます")}`, [
          { text: t("あとで"), style: "cancel" },
          { text: t("招待し直す"), onPress: () => router.push({ pathname: "/marmot/settings", params: { id: made.id } }) },
        ]);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
      setStep(null);
    }
  };

  return (
    <ScreenFrame>
      <Window title={t("グループチャットを作る")} onClose={goBack}>
        {!me ? (
          <EmptyState title={t("ログインすると使えます")} />
        ) : !on ? (
          <EmptyState
            title={t("グループチャットをはじめると作れます")}
            body={t("はじめると、ほかの人から招待を受け取れるようになり、グループも作れます")}
            action={{ label: starting ? t("はじめています…") : t("グループチャットをはじめる"), onPress: () => void start() }}
          />
        ) : phase === "error" ? (
          <EmptyState title={t("グループチャットを読み込めませんでした")} body={error ?? undefined} action={{ label: t("もう一度"), onPress: () => void start() }} />
        ) : phase !== "ready" ? (
          <View className="gap-[10px] pt-[12px]">
            <Txt tone="sub" className="px-[16px] text-[12.5px]">
              {t("グループチャットを読み込んでいます…")}
            </Txt>
            <SkeletonRows count={3} />
          </View>
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
            <CompatNotice compact />
            <View className="gap-[6px]">
              <Txt tone="sub" className="text-[12px] font-bold">
                {t("グループの名前")}
              </Txt>
              <TextField value={name} onChangeText={setName} placeholder={t("例：週末ののろし会")} accessibilityLabel={t("グループの名前")} maxLength={60} editable={!busy} />
            </View>
            <View className="gap-[6px]">
              <Txt tone="sub" className="text-[12px] font-bold">
                {t("どんなグループか（なくてもよい）")}
              </Txt>
              <TextField value={about} onChangeText={setAbout} placeholder={t("参加者にだけ見えます")} accessibilityLabel={t("グループの説明")} maxLength={200} editable={!busy} />
            </View>
            <View className="gap-[6px]">
              <Txt tone="sub" className="text-[12px] font-bold">
                {t("招待する人（{n} 人）", { n: picked.length })}
              </Txt>
              <InvitePicker picked={picked} onChange={setPicked} states={states} onStates={setStates} max={Math.min(20, MAX_MARMOT_MEMBERS - 1)} />
            </View>
            {/* 縦に並ぶ中の Button は高さを渡す（iPhone で縦に伸びた。10-103 章） */}
            <Button label={label} icon="users" variant="primary" size="lg" disabled={cannot} onPress={() => void create()} style={{ height: 50 }} />
            {busy && picked.length > 0 && !signsWithoutAsking() ? (
              <Txt tone="sub" className="text-center text-[12px] leading-[18px]">
                {t("署名アプリ・ブラウザ拡張の確認が出たら許してください（招待を送るのに要ります）")}
              </Txt>
            ) : null}
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
