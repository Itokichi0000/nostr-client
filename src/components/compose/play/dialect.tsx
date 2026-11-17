// 語尾フィルター（遊び機能 dialect）：投稿画面の札「語尾を変える」。口調を選んで「変換する」を押すと、本文を書き換える。
// AI は使わず、手元の置き換えの表（lib/dialect.ts）だけ。URL・nostr:・ハッシュタグ・メンション・絵文字は変えない。
// 送るときに勝手には変えない（変えた文を見てから、自分で送る）。「元に戻す」で、変える前の文に戻せる
import { View } from "react-native";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { t } from "@/i18n";
import { convertDialect, DIALECTS, type Dialect } from "@/lib/dialect";
import { feedback } from "@/lib/feedback";
import { PanelChoice, PanelNote, PlayPanel } from "./post2Parts";
import type { ComposePlayCtx } from "./registry";
import { registerComposePlay } from "./registry";

/** before：変える前の文（「元に戻す」で戻す先）。after：変えたあとの文（そのあと自分で書き直したかを見る） */
type Value = { dialect: Dialect; before: string | null; after: string | null };

function DialectPanel({ value, onChange, ctx }: { value: Value; onChange: (next: Value) => void; ctx: ComposePlayCtx }) {
  const current = DIALECTS.find((d) => d.id === value.dialect) ?? DIALECTS[0];
  const convert = () => {
    // 続けて別の口調にするときは、変える前の文から変える（関西弁にした文を、さらに武士語にしない）。
    // 変えたあとに自分で書き直していたら、いまの文から変える（書き直した分を消さない）
    const base = value.before !== null && ctx.text === value.after ? value.before : ctx.text;
    if (!base.trim()) {
      feedback.error();
      return toast(t("先に本文を書いてください"), "error");
    }
    const converted = convertDialect(base, value.dialect);
    if (converted === base) return toast(t("この文には変えられる言葉がありませんでした"));
    feedback.pop(true);
    onChange({ ...value, before: base, after: converted });
    ctx.setText(converted);
  };
  const undo = () => {
    if (value.before === null) return;
    feedback.pop(false);
    ctx.setText(value.before);
    onChange({ ...value, before: null, after: null });
  };
  return (
    <PlayPanel icon="smile" title={t("語尾を変える")} testID="play-dialect-panel">
      <View className="flex-row flex-wrap gap-[6px]" accessibilityRole="radiogroup">
        {DIALECTS.map((d) => (
          <PanelChoice key={d.id} label={t(d.label)} a11y={t("口調：{name}", { name: t(d.label) })} on={d.id === value.dialect} onPress={() => onChange({ ...value, dialect: d.id })} />
        ))}
      </View>
      <PanelNote>{t("例：{sample}", { sample: current.sample })}</PanelNote>
      <View className="flex-row flex-wrap gap-[8px]">
        <Button label={t("変換する")} icon="smile" variant="accent" size="sm" onPress={convert} />
        {value.before !== null ? <Button label={t("元に戻す")} icon="reply" size="sm" onPress={undo} /> : null}
      </View>
    </PlayPanel>
  );
}

registerComposePlay<Value>({
  id: "dialect",
  flag: "dialect",
  icon: "smile",
  label: "語尾を変える", // i18n-ignore（出すところで t() を通す）
  short: "語尾", // i18n-ignore（出すところで t() を通す）
  initial: () => ({ dialect: "kansai", before: null, after: null }),
  Panel: DialectPanel,
});
