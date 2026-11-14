// 設定 → リレー →「おすすめの組」。押して確かめると、このアプリのリレー（prefs.relays）をその組に入れ替える。
// つなぎ直しは、ほかの編集と同じく Services（applyRelays）がする。自分のリレー一覧（NIP-65）は変えない
import { toast } from "@/components/overlay/Toast";
import { isSamePreset, RELAY_PRESETS, type RelayPreset } from "@/config/relayPresets";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { Card, Row } from "./parts";

function apply(preset: RelayPreset) {
  usePrefs.setState({ relays: [...preset.relays] });
  feedback.tap();
  toast(t("リレーを「{name}」の組にしました", { name: t(preset.name) }));
}

export function RelayPresetsCard() {
  const relays = usePrefs((s) => s.relays);
  const confirm = (preset: RelayPreset) =>
    Alert.alert(
      t("リレーを「{name}」の組にしますか？", { name: t(preset.name) }),
      t("いまのリレーの一覧を、この組の {n} 個に入れ替えます（自分のリレー一覧（NIP-65）は変わりません）。", { n: preset.relays.length }),
      [
        { text: t("やめる"), style: "cancel" },
        { text: t("この組にする"), onPress: () => apply(preset) },
      ],
    );
  return (
    <Card title={t("おすすめの組")} footer={t("押すと、このアプリのリレーをその組に入れ替えます。あとから 1 つずつ足したり外したりできます。")} testID="relay-presets">
      {RELAY_PRESETS.map((p) => {
        const current = isSamePreset(relays, p);
        const name = t(p.name);
        return (
          <Row
            key={p.id}
            icon={current ? "check" : "server"}
            iconColor={current ? "#17b26a" : "#0f9d8a"}
            label={name}
            bold={current}
            hint={`${t(p.desc)} · ${t("{n} 個のリレー", { n: p.relays.length })}`}
            value={current ? t("いまの組") : undefined}
            chevron={!current}
            accessibilityLabel={current ? t("おすすめの組：{name}（いまの組）", { name }) : t("おすすめの組：{name}", { name })}
            onPress={current ? undefined : () => confirm(p)}
          />
        );
      })}
    </Card>
  );
}
