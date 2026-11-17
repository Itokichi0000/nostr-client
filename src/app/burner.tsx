// 使い捨て投稿（遊び機能 burner。初期オフ。ブラウザと Mac アプリだけ）：文を書いて送ると、その場で作った鍵で署名して送り、
// 鍵はどこにも保存せずに捨てる（nostr/burner.ts）。写真・メンションは付けない。1 分に 1 回まで。送る前に必ず確かめる。
// iPhone・Android には出さない（App Store・Google Play の決まり：名前のない投稿の機能を入れない）。機能がオフ・使えない端末では、
// 中身を読み込まずに「オフになっています」と出す
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, TextInput, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { BURNER_MAX_CHARS, burnerBody } from "@/lib/play/burner";
import { usePlay } from "@/lib/play/flags";
import { stopIfSecret } from "@/lib/secretGuard";
import { burnerWait, sendBurner } from "@/nostr/burner";
import { useTheme } from "@/theme/ThemeProvider";

function BurnerForm() {
  const { colors } = useTheme();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentId, setSentId] = useState<string | null>(null);
  const chars = [...text.trim()].length;

  const send = async () => {
    setBusy(true);
    try {
      const id = await sendBurner(text);
      feedback.sent();
      setText("");
      setSentId(id);
      toast(t("使い捨ての鍵で上げました。鍵は捨てました"));
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const press = () => {
    if (busy) return;
    if (!burnerBody(text)) {
      feedback.error();
      return toast(chars > BURNER_MAX_CHARS ? t("{n} 文字までにしてください", { n: BURNER_MAX_CHARS }) : t("本文を書いてください"), "error");
    }
    // 秘密鍵（nsec1…）が入っていたら送らずに、わけを出す（打った文は残す）
    if (stopIfSecret(text)) return;
    const wait = burnerWait();
    if (wait > 0) {
      feedback.error();
      return toast(t("使い捨て投稿は 1 分に 1 回までです（あと {n} 秒）", { n: Math.ceil(wait / 1000) }), "error");
    }
    Alert.alert(t("使い捨ての鍵で上げますか？"), t("だれが書いたかは残りませんが、リレーには IP が見えます。消すことはできません。"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("上げる"), style: "destructive", onPress: () => void send() },
    ]);
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 14, gap: 12 }}>
      <View className="gap-[6px] rounded-[16px] bg-soft px-[14px] py-[12px]" testID="burner-notice">
        <View className="flex-row items-center gap-[6px]">
          <Icon name="eye-off" size={15} tone="accent" />
          <Txt tone="accent" className="text-[13px] font-bold">
            {t("その場で作った鍵で上げて、鍵をすぐ捨てます")}
          </Txt>
        </View>
        <Txt className="text-[13px] leading-[19px]">{t("だれが書いたかは残りませんが、リレーには IP が見えます。消すことはできません。")}</Txt>
        <Txt tone="sub" className="text-[12px] leading-[17px]">
          {t("送るのは、ふだんと同じリレーへの同じ接続です。リレーの運営者には、あなたのアカウントと結びつけられることがあります。写真・メンションは付けられません。1 分に 1 回まで。")}
        </Txt>
      </View>
      <View className="rounded-[16px] border border-line bg-panel px-[14px] py-[12px]">
        <TextInput
          accessibilityLabel={t("使い捨て投稿の本文")}
          placeholder={t("名前を出さずに言いたいこと")}
          placeholderTextColor={colors.sub}
          selectionColor={colors.accent}
          underlineColorAndroid="transparent"
          multiline
          value={text}
          onChangeText={setText}
          editable={!busy}
          style={{ minHeight: 140, color: colors.fg, fontSize: 16, lineHeight: 23, padding: 0, textAlignVertical: "top", outlineWidth: 0, outlineStyle: "none" as never }}
        />
        <Txt tone={chars > BURNER_MAX_CHARS ? "hot" : "sub"} className="self-end text-[11.5px]">
          {chars} / {BURNER_MAX_CHARS}
        </Txt>
      </View>
      <Button label={busy ? t("上げています…") : t("使い捨ての鍵で上げる")} icon="send" variant="primary" size="lg" disabled={busy} onPress={press} />
      {sentId ? (
        <View className="flex-row items-center gap-[8px]">
          <Txt tone="sub" className="flex-1 text-[12.5px] leading-[17px]">
            {t("上げた投稿は、もうあなたのものとして消せません。")}
          </Txt>
          <Button label={t("上げた投稿を見る")} size="sm" onPress={() => router.push(`/thread/${sentId}`)} />
        </View>
      ) : null}
    </ScrollView>
  );
}

export default function BurnerScreen() {
  const on = usePlay("burner");
  return (
    <ScreenFrame>
      <Window title={t("使い捨て投稿")} onClose={goBack}>
        {on ? <BurnerForm /> : <EmptyState title={t("使い捨て投稿はオフになっています")} body={t("ブラウザと Mac アプリで、設定 →「遊び機能」でオンにすると使えます（iPhone・Android にはありません）")} />}
      </Window>
    </ScreenFrame>
  );
}
