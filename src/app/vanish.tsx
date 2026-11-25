// 設定 → アカウント →「アカウントを消す」（NIP-62）。何が起きるかを読んで、取り消せないことに印を付けてから、
// もう一度確かめて消す（確認は 2 段）。消すと、この端末の記録も消してログアウトする
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon, type IconName } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Group, Note } from "@/components/settings/parts";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { npubOf } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount, useSignerMode } from "@/nostr/account";
import { useForgetAndLogout } from "@/nostr/forgetAccount";
import { MAX_REASON, requestVanish } from "@/nostr/vanish";
import { t } from "@/i18n";

// 文は出すときに t() で訳す
const STEPS: { icon: IconName; text: string }[] = [
  // i18n-ignore
  { icon: "send", text: "つながるリレーすべてに「このアカウントの投稿・反応・DM などを消してください」という依頼（NIP-62）を送ります" },
  // i18n-ignore
  { icon: "user-x", text: "プロフィールの名前・紹介・アイコン・バナーを空にします" },
  // i18n-ignore
  { icon: "trash", text: "この端末から、秘密鍵・DM・予約・下書きなどの記録を消して、ログアウトします" },
];

// 文は出すときに t() で訳す
const CAUTIONS = [
  // i18n-ignore
  "取り消せません。消したあとに同じ鍵でログインしても、消えたものは戻りません",
  // i18n-ignore
  "依頼を読まないリレー・ほかのクライアント（アプリ）は、消さないことがあります。だれかが保存した写し・スクリーンショットも残ります",
  // i18n-ignore
  "秘密鍵（nsec）を持っている人は、だれでもまた同じアカウントで書けてしまいます。控えた nsec・12 語の言葉は捨ててください",
];

function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      aria-checked={checked}
      accessibilityLabel={label}
      onPress={() => {
        feedback.tap();
        onChange(!checked);
      }}
      hitSlop={6}
      className="flex-row items-center gap-[10px]"
    >
      <View className={`h-[22px] w-[22px] items-center justify-center rounded-[7px] border-2 ${checked ? "border-hot bg-hot" : "border-line bg-panel"}`}>
        {checked ? <Icon name="check" size={14} tone="panel" weight={2.6} /> : null}
      </View>
      <Txt className="flex-1 text-[13px] leading-[19px]">{label}</Txt>
    </Pressable>
  );
}

export default function VanishScreen() {
  const me = useAccount((s) => s.pubkey);
  const mode = useSignerMode();
  const forgetAndLogout = useForgetAndLogout();
  const [reason, setReason] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const readonly = mode === "readonly";

  const run = async () => {
    if (!me) return;
    setBusy(true);
    setProblem(null);
    feedback.press();
    try {
      const result = await requestVanish(reason, setStep);
      setStep(t("この端末の記録を消しています…"));
      const next = await forgetAndLogout(me);
      feedback.sent();
      toast(
        result.profileCleared
          ? t("{ok} / {all} のリレーに消す依頼が届きました。ログアウトしました", { ok: result.delivered, all: result.targets })
          : t("{ok} / {all} のリレーに消す依頼が届きました（プロフィールは空にできませんでした）。ログアウトしました", { ok: result.delivered, all: result.targets }),
      );
      // ほかのアカウントがあれば、そのアカウントのホームへ（なければ、ログイン画面に切り替わる）
      if (next) router.replace("/");
    } catch (e) {
      feedback.error();
      setStep(null);
      setProblem(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  // 2 段目の確認：最後にもう一度だけ
  const confirm = () => {
    if (readonly) return explainReadonly();
    // やめるわけは公開される（秘密鍵が入っていたら送らない）
    if (stopIfSecret(reason)) return;
    if (!understood) {
      feedback.error();
      setProblem(t("上の「取り消せないことがわかりました」に印を付けてください"));
      return;
    }
    Alert.alert(t("本当にアカウントを消しますか？"), t("消す依頼はすぐに送られ、取り消せません。この端末からもログアウトします。"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("消す"), style: "destructive", onPress: () => void run() },
    ]);
  };

  return (
    <ScreenFrame tone="page">
      <Window title={t("アカウントを消す")} onClose={busy ? undefined : goBack}>
        <ScrollView className="bg-page" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingTop: 12, paddingBottom: 28 }}>
          <Group title={t("消すと、こうなります")} icon="trash">
            <Txt tone="sub" className="text-[12px]" numberOfLines={1} ellipsizeMode="middle" selectable>
              {me ? npubOf(me) : "-"}
            </Txt>
            {STEPS.map((s) => (
              <View key={s.text} className="flex-row items-start gap-[10px]">
                <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-soft">
                  <Icon name={s.icon} size={15} tone="accent" />
                </View>
                <Txt className="flex-1 text-[13.5px] leading-[20px]">{t(s.text)}</Txt>
              </View>
            ))}
          </Group>

          <Group title={t("気をつけること")} icon="flag">
            {CAUTIONS.map((c) => (
              <Txt key={c} tone="hot" className="text-[13px] leading-[20px]">
                {t("・{text}", { text: t(c) })}
              </Txt>
            ))}
          </Group>

          {readonly ? (
            <Group title={t("いまのログインでは消せません")} icon="lock">
              <Note>{t("読み取り専用のログインでは、消す依頼に署名できません。秘密鍵・署名アプリ・ブラウザ拡張でログインし直してから消してください。この端末からだけ外すなら、設定の「ログアウト」を使ってください。")}</Note>
              <View className="flex-row">
                <Button icon="key" label={t("ログインし直す")} onPress={explainReadonly} />
              </View>
            </Group>
          ) : (
            <Group title={t("消す")} icon="user-x">
              <TextField
                value={reason}
                onChangeText={setReason}
                placeholder={t("やめるわけ（なくてもよい。公開されます）")}
                accessibilityLabel={t("やめるわけ")}
                maxLength={MAX_REASON}
                editable={!busy}
              />
              <Check checked={understood} onChange={setUnderstood} label={t("取り消せないこと・消えないものがあることがわかりました")} />
              <View className="flex-row">
                <Button icon="trash" variant="outline" label={busy ? t("消しています…") : t("アカウントを消す")} disabled={busy} onPress={confirm} />
              </View>
              {step ? (
                <Txt tone="sub" className="text-[12.5px]" accessibilityLiveRegion="polite">
                  {step}
                </Txt>
              ) : null}
              {problem ? (
                <Txt tone="hot" className="text-[12.5px] leading-[19px]" accessibilityLiveRegion="polite">
                  {problem}
                </Txt>
              ) : null}
            </Group>
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
