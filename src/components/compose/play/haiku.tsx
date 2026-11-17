// 俳句モード（遊び機能 haiku）：投稿画面の札「俳句・川柳にする」。上五・中七・下五の 3 つの欄と、それぞれの音の数。
// 3 つの欄は本文の 1〜3 行目そのもの（欄で打っても、上の入力欄で打っても同じ文になる）。
// 漢字・英数字の入った句は、よみ（かな）を打つ欄を出して、よみで数える（よみは数えるためだけで、送らない）。
// 5・7・5 に合っていなくても送れる（合っていないことは出す）。送るときに ["noroshi-verse", "5-7-5"] を付ける
import { View } from "react-native";

import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { checkHaiku, haikuBody, haikuLines, joinHaiku, needsReading, VERSE_SHAPE } from "@/lib/play/haiku";
import { CUSTOM_TAGS } from "@/nostr/customEvents";
import { PanelNote, PlayPanel } from "./post2Parts";
import type { ComposePlayCtx } from "./registry";
import { registerComposePlay } from "./registry";

/** よみ（句ごと。数えるためだけ） */
type Value = { readings: string[] };

const PARTS = ["上五", "中七", "下五"]; // i18n-ignore（出すところで t() を通す）

function HaikuPanel({ value, onChange, ctx }: { value: Value; onChange: (next: Value) => void; ctx: ComposePlayCtx }) {
  const lines = haikuLines(ctx.text);
  const check = checkHaiku(ctx.text, value.readings);
  const setLine = (i: number, next: string) => {
    const out = [...lines];
    out[i] = next.replace(/\n/g, " ");
    ctx.setText(joinHaiku(out));
  };
  const setReading = (i: number, next: string) => {
    const readings = [...value.readings];
    readings[i] = next;
    onChange({ readings });
  };
  return (
    <PlayPanel icon="article" title={t("俳句・川柳にする")} testID="play-haiku-panel">
      {PARTS.map((name, i) => {
        const part = check.parts[i];
        const fits = !part.unknown && part.mora === part.want;
        const asksReading = needsReading(lines[i]);
        return (
          <View key={name} className="gap-[4px]">
            <View className="flex-row items-center gap-[8px]">
              <Txt tone="sub" className="w-[34px] text-[12px] font-bold">
                {t(name)}
              </Txt>
              <TextField className="flex-1" accessibilityLabel={t(name)} value={lines[i]} onChangeText={(v) => setLine(i, v)} maxLength={60} />
              <Txt
                testID={`play-haiku-count-${i}`}
                tone={fits ? "accent" : part.unknown ? "sub" : "hot"}
                className="w-[46px] text-right text-[13px] font-bold"
                accessibilityLabel={
                  part.unknown ? t("{name}：{n} 音より多い（目安 {want} 音）", { name: t(name), n: part.mora, want: part.want }) : t("{name}：{n} 音（目安 {want} 音）", { name: t(name), n: part.mora, want: part.want })
                }
              >
                {part.unknown ? `${part.mora}+/${part.want}` : `${part.mora}/${part.want}`}
              </Txt>
            </View>
            {asksReading ? (
              <View className="flex-row items-center gap-[8px]">
                <Txt tone="sub" className="w-[34px] text-[11px]">
                  {t("よみ")}
                </Txt>
                <TextField
                  className="flex-1"
                  accessibilityLabel={t("{name}のよみ（かな）", { name: t(name) })}
                  placeholder={t("かなで打つと、音を数えられます")}
                  value={value.readings[i] ?? ""}
                  onChangeText={(v) => setReading(i, v)}
                  maxLength={60}
                />
                <View className="w-[46px]" />
              </View>
            ) : null}
          </View>
        );
      })}
      <PanelNote tone={check.ok ? "accent" : "sub"}>
        {check.ok
          ? t("5・7・5 にそろっています")
          : check.unknown
            ? t("漢字・英数字の句は、よみを入れると数えられます（このままでも送れます）")
            : t("5・7・5 に合っていません（このままでも送れます）")}
      </PanelNote>
    </PlayPanel>
  );
}

registerComposePlay<Value>({
  id: "haiku",
  flag: "haiku",
  icon: "article",
  label: "俳句・川柳にする", // i18n-ignore（出すところで t() を通す）
  short: "俳句", // i18n-ignore（出すところで t() を通す）
  noThread: true,
  // 合言葉と俳句は、どちらも本文を丸ごと作り替えるので、一緒には選べない（あとから選んだものが残る）
  group: "post2Body",
  // 引用は、引用元の印（nostr:nevent…）が句の行に入ってしまうので選べない
  available: (ctx) => !ctx.isQuote,
  initial: () => ({ readings: ["", "", ""] }),
  Panel: HaikuPanel,
  validate: (ctx) => (haikuBody(ctx.text) ? null : "句を書いてください"), // i18n-ignore（host が t() を通す）
  apply: (draft) => ({ text: haikuBody(draft.text), tags: [...draft.tags, [CUSTOM_TAGS.verse, VERSE_SHAPE]] }),
});
